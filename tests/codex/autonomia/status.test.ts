import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readStatus } from '../../../hooks/codex/autonomia/commands/read-status.ts';
import {
  writeRunState,
} from '../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { getRunState } from '../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';

const SESSION = 'session-1';
const STARTED_AT = '2026-12-20T08:00:00.000Z';
const RUN_ID = '2026-12-20T08-00-00Z';
const DEADLINE = '2026-12-20T20:00:00.000Z';

// The run directory Claude Code's start names for SESSION's run.
function runDirectoryOf(projectRoot: string): string {
  return join(projectRoot, '.yapus', 'afk', 'claude', '2026-12', SESSION, '20T08-00-00Z');
}

test('shows no run when the session has no run state', (t) => {
  assert.deepEqual(readStatus(makeTempDir(t), SESSION), { phase: 'none' });
});

test('shows the id, deadline and run directory of an active run', (t) => {
  const stateDir = makeTempDir(t);
  const projectRoot = join(stateDir, 'project');

  writeRunState(stateDir, SESSION, getRunState(projectRoot, SESSION, STARTED_AT));

  assert.deepEqual(readStatus(stateDir, SESSION), {
    phase: 'active', id: RUN_ID, deadline: DEADLINE, directory: runDirectoryOf(projectRoot),
  });
});

test('shows a run that waits with its questions, until a row of the run ends the wait', (t) => {
  const stateDir = makeTempDir(t);
  const projectRoot = join(stateDir, 'project');
  const directory = runDirectoryOf(projectRoot);
  const asks = [{ items: ['F1', 'F7'], question: 'May I end the run?' }];
  const wait = { since: '2026-12-20T09:00:00.000Z', passed: 6, held: 1, total: 9, asks };
  const run = { id: RUN_ID, deadline: DEADLINE, directory };
  const row = (n: number, kind: string) => `${ JSON.stringify({ n, kind, time: wait.since }) }\n`;

  writeRunState(stateDir, SESSION, getRunState(projectRoot, SESSION, STARTED_AT));
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'record.jsonl'), row(1, 'revision') + row(2, 'ask'));
  writeFileSync(join(directory, 'waiting.json'), JSON.stringify({ ...wait, lastRow: 2 }));

  assert.deepEqual(readStatus(stateDir, SESSION), {
    phase: 'waiting', ...run, report: join(directory, 'return.md'), ...wait,
    next: 'The person types an answer to go on, or $autonomia:afk off to end the run.',
  });
  appendFileSync(join(directory, 'record.jsonl'), row(3, 'reply'));
  assert.deepEqual(readStatus(stateDir, SESSION), { phase: 'active', ...run });
});

test('shows an active run when its waiting.json is damaged', (t) => {
  const stateDir = makeTempDir(t);
  const projectRoot = join(stateDir, 'project');

  writeRunState(stateDir, SESSION, getRunState(projectRoot, SESSION, STARTED_AT));
  mkdirSync(runDirectoryOf(projectRoot), { recursive: true });
  writeFileSync(join(runDirectoryOf(projectRoot), 'waiting.json'), '{"since":1}');
  assert.equal(readStatus(stateDir, SESSION).phase, 'active');
  writeFileSync(join(runDirectoryOf(projectRoot), 'waiting.json'), '{"since":');
  assert.equal(readStatus(stateDir, SESSION).phase, 'active');
});

test('shows the report in the run directory of an ended run', (t) => {
  const stateDir = makeTempDir(t);
  const projectRoot = join(stateDir, 'project');

  writeRunState(stateDir, SESSION, {
    ...getRunState(projectRoot, SESSION, STARTED_AT),
    endedAt: '2026-12-20T09:00:00.000Z', endReason: 'off',
  });

  assert.deepEqual(readStatus(stateDir, SESSION), {
    phase: 'ended',
    id: RUN_ID,
    deadline: DEADLINE,
    directory: runDirectoryOf(projectRoot),
    report: join(runDirectoryOf(projectRoot), 'return.md'),
  });
});

test('shows the path of a run state that cannot be used', (t) => {
  const stateDir = makeTempDir(t);
  const directory = join(stateDir, 'sessions', SESSION, 'autonomia');
  const path = join(directory, 'afk.json');

  mkdirSync(directory, { recursive: true });
  writeFileSync(path, '{');

  assert.deepEqual(readStatus(stateDir, SESSION), { phase: 'invalid', path });
});

test('refuses a session id that cannot name a folder', (t) => {
  assert.throws(() => readStatus(makeTempDir(t), '../other'), /Invalid session id/u);
});
