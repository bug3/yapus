import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { runProgram } from '../../../hooks/codex/autonomia/afk/run-program.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';

const LIMIT_MS = 30_000;
// Node starts well inside the limit, and the preload waits past it.
const OUTLAST_LIMIT_MS = 1500;
const OUTLAST_MS = 1500;

function programEnv(home: string): NodeJS.ProcessEnv {
  return { PATH: process.env.PATH, HOME: home };
}

test('runs a program with the hook input on stdin and returns its exit and output', (t) => {
  const home = makeTempDir(t);
  const input = JSON.stringify({
    session_id: 'session-1', hook_event_name: 'SessionStart', source: 'compact', cwd: home,
  });

  assert.deepEqual(runProgram('recall', [], {
    stdin: input, env: programEnv(home), limitMs: LIMIT_MS,
  }), { kind: 'exited', status: 0, stdout: '', stderr: '' });
});

test('returns the exit 2 and the stderr of a program that refuses its stdin', (t) => {
  const home = makeTempDir(t);
  const run = runProgram('recall', [], {
    stdin: 'not json', env: programEnv(home), limitMs: LIMIT_MS,
  });

  assert.ok(run.kind === 'exited');
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^yapus autonomia afk recall: stdin is not JSON/u);
});

test('passes the words after the program name', (t) => {
  const home = makeTempDir(t);
  const dataDir = join(home, 'data');

  mkdirSync(dataDir);

  const run = runProgram('command', [dataDir, 'session-1'], {
    stdin: '', env: programEnv(home), limitMs: LIMIT_MS,
  });

  assert.ok(run.kind === 'exited');
  assert.ok(run.stderr.includes(dataDir));
});

test('returns a timeout when the program outlasts its limit', (t) => {
  const home = makeTempDir(t);

  assert.deepEqual(runProgram('recall', [], {
    stdin: '{}', env: programEnv(home), limitMs: 1,
  }), { kind: 'timeout' });
});

test('stops the node run.sh started when the program outlasts its limit', async (t) => {
  const home = makeTempDir(t);
  const preload = join(home, 'outlast.cjs');

  // Loaded before the program: it marks its start, waits past the limit and
  // marks that it outlived it.
  writeFileSync(preload, [
    'const { writeFileSync } = require(\'node:fs\');',
    `writeFileSync(${ JSON.stringify(join(home, 'started')) }, '');`,
    `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ String(OUTLAST_MS) });`,
    `writeFileSync(${ JSON.stringify(join(home, 'outlived')) }, '');`,
  ].join('\n'));

  const env = { ...programEnv(home), NODE_OPTIONS: `--require ${ JSON.stringify(preload) }` };
  const run = runProgram('recall', [], { stdin: '{}', env, limitMs: OUTLAST_LIMIT_MS });

  await setTimeout(OUTLAST_MS + OUTLAST_LIMIT_MS);

  assert.deepEqual(run, { kind: 'timeout' });
  assert.equal(existsSync(join(home, 'started')), true);
  assert.equal(existsSync(join(home, 'outlived')), false);
});

test('returns missing when bash is not on the given path', (t) => {
  const home = makeTempDir(t);

  assert.deepEqual(runProgram('recall', [], {
    stdin: '{}', env: { PATH: join(home, 'empty'), HOME: home }, limitMs: LIMIT_MS,
  }), { kind: 'missing' });
});
