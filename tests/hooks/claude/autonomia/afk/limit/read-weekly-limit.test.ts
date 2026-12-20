import assert from 'node:assert/strict';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  type ClaudeRun,
  type ClaudeRunner,
  readWeeklyLimit,
  runClaude,
} from '../../../../../../hooks/claude/autonomia/afk/limit/read-weekly-limit.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const EXECUTABLE = 0o755;
// How long past its time limit a run of claude may take to come back.
const GRACE_MS = 3000;
const ON_SUBSCRIPTION = {
  billing: { authMethod: 'claude.ai', apiProvider: 'firstParty' },
  nestedSessions: true,
} as const;
// What claude -p /usage printed, its week lines indented as on screen.
const USAGE = 'Session usage\n'
  + '  Current session: 4% used\n'
  + '  Current week (all models): 31% used, resets Dec 24\n'
  + '  Current week (Opus): 12% used, resets Dec 24\n';
const PASSED: ClaudeRun = { error: undefined, status: 0, signal: undefined, stdout: USAGE };

test('keeps the trimmed lines that open with Current week ( and passes the arguments', () => {
  const calls: unknown[] = [];
  const runner: ClaudeRunner = (args, timeoutMs) => {
    calls.push([args, timeoutMs]);

    return PASSED;
  };

  assert.deepEqual(readWeeklyLimit(ON_SUBSCRIPTION, runner), {
    kind: 'read',
    lines: [
      'Current week (all models): 31% used, resets Dec 24',
      'Current week (Opus): 12% used, resets Dec 24',
    ],
  });
  assert.deepEqual(calls, [[['-p', '/usage', '--no-session-persistence'], 60000]]);
});

test('reads nothing and runs nothing with nested sessions off or a billed login', () => {
  const runner: ClaudeRunner = () => assert.fail('the runner ran');

  assert.deepEqual(
    [
      readWeeklyLimit({ ...ON_SUBSCRIPTION, nestedSessions: false }, runner),
      readWeeklyLimit(
        { ...ON_SUBSCRIPTION, billing: { authMethod: 'api-key', apiProvider: 'firstParty' } },
        runner,
      ),
      readWeeklyLimit(
        { ...ON_SUBSCRIPTION, billing: { authMethod: 'claude.ai', apiProvider: 'bedrock' } },
        runner,
      ),
    ],
    [
      { kind: 'unread', cause: 'nested Claude sessions are off in this run' },
      { kind: 'unread', cause: 'the run\'s login is not a claude.ai subscription' },
      { kind: 'unread', cause: 'the run\'s login is not a claude.ai subscription' },
    ],
  );
});

test('gives a cause, not an error, for a runner that throws', () => {
  const runner: ClaudeRunner = () => {
    throw new Error('spawn failed\nat the second line');
  };

  assert.deepEqual(readWeeklyLimit(ON_SUBSCRIPTION, runner), {
    kind: 'unread',
    cause: 'claude -p /usage could not start: spawn failed',
  });
});

test('names a spawn error, the time limit, an exit code and a signal', () => {
  const failed = (run: Partial<ClaudeRun>): unknown =>
    readWeeklyLimit(ON_SUBSCRIPTION, () => ({ ...PASSED, ...run }));

  assert.deepEqual(
    [
      failed({ error: Object.assign(new Error('spawnSync claude ENOENT'), { code: 'ENOENT' }) }),
      failed({
        error: Object.assign(new Error('spawnSync claude ETIMEDOUT'), { code: 'ETIMEDOUT' }),
        status: undefined,
        signal: 'SIGTERM',
      }),
      failed({ status: 1 }),
      failed({ status: undefined, signal: 'SIGKILL' }),
    ],
    [
      { kind: 'unread', cause: 'claude -p /usage could not start: spawnSync claude ENOENT' },
      { kind: 'unread', cause: 'claude -p /usage did not end within 60 seconds' },
      { kind: 'unread', cause: 'claude -p /usage exited 1' },
      { kind: 'unread', cause: 'claude -p /usage exited SIGKILL' },
    ],
  );
});

test('names a reading with no week line', () => {
  const runner: ClaudeRunner = () => ({ ...PASSED, stdout: 'Current session: 4% used\n' });

  assert.deepEqual(readWeeklyLimit(ON_SUBSCRIPTION, runner), {
    kind: 'unread',
    cause: 'no line opens with "Current week ("',
  });
});

test('keeps no week line without a percent sign, and names a reading with none left', () => {
  const read = (stdout: string): unknown =>
    readWeeklyLimit(ON_SUBSCRIPTION, () => ({ ...PASSED, stdout }));

  assert.deepEqual(
    [
      read('Current week (all models):\n  31% used\n'),
      read('Current week (all models):\nCurrent week (Opus): 12% used\n'),
    ],
    [
      {
        kind: 'unread',
        cause: 'no line that opens with "Current week (" holds a percent sign',
      },
      { kind: 'read', lines: ['Current week (Opus): 12% used'] },
    ],
  );
});

test('runs the first claude on PATH with the arguments and no input', (t) => {
  useClaude(t, 'read -r line && echo "stdin: $line"; printf "%s|" "$@"');

  const ran = runClaude(['-p', '/usage'], 10000);

  assert.deepEqual([ran.status, ran.stdout], [0, '-p|/usage|']);
});

test('ends a claude that runs past the time limit', (t) => {
  useClaude(t, 'sleep 5');

  const ran = runClaude([], 100);

  assert.deepEqual([ran.error?.message, ran.status], ['spawnSync claude ETIMEDOUT', undefined]);
});

test('ends a claude that ignores the first signal within the time limit and a grace', (t) => {
  // Ignores SIGTERM and runs for 10 seconds unless killed.
  useClaude(t, 'trap "" TERM\ni=0\nwhile [ $i -lt 10 ]; do sleep 1; i=$((i+1)); done');

  const start = Date.now();
  const ran = runClaude([], 300);

  assert.deepEqual(
    [ran.error?.message, ran.status, Date.now() - start < 300 + GRACE_MS],
    ['spawnSync claude ETIMEDOUT', undefined, true],
  );
});

// Puts a claude that runs the script first on PATH while the test runs, so
// the machine's own is never started.
function useClaude(t: TestContext, script: string): void {
  const bin = makeTempDir(t);
  const claude = join(bin, 'claude');
  const path = process.env.PATH;

  writeFileSync(claude, `#!/bin/sh\n${ script }\n`);
  chmodSync(claude, EXECUTABLE);
  process.env.PATH = `${ bin }:${ path ?? '' }`;
  t.after(() => {
    process.env.PATH = path;
  });
}
