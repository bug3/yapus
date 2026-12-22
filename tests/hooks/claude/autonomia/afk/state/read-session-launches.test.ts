import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  readSessionLaunches,
  type SessionLaunch,
} from '../../../../../../hooks/claude/autonomia/afk/state/read-session-launches.ts';
import {
  getAgentsPath,
  type LaunchRow,
  type ReturnRow,
} from '../../../../../../hooks/claude/orchestra/record-agent-row.ts';
import {
  getReadyWork,
} from '../../../../../../hooks/claude/autonomia/afk/stop/nudge/get-ready-work.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const LAUNCH: LaunchRow = {
  time: '2026-12-20T10:00:00Z',
  hook: 'launch',
  sessionId: 's1',
  subject: 'orchestra:finisher',
  allowed: true,
  reason: '',
  description: '[deep] SP2 S3 build the reader',
  toolUseId: 'toolu_1',
  promptId: undefined,
  model: undefined,
  effort: undefined,
  callerId: undefined,
};
const RETURN: ReturnRow = {
  time: '2026-12-20T11:00:00Z',
  hook: 'return',
  sessionId: 's1',
  subject: 'orchestra:finisher',
  allowed: true,
  reason: '',
  agentId: 'a1',
  status: 'DONE',
  verdict: undefined,
  length: 40,
  turns: undefined,
  toolUses: undefined,
  tokens: undefined,
  durationMs: undefined,
  model: undefined,
};

test('reads an allowed launch of the session with its time, type and id tokens', (t) => {
  const dataDir = writeRecord(t, [JSON.stringify(LAUNCH)]);

  assert.deepEqual(readSessionLaunches(dataDir, 's1'), {
    kind: 'read',
    launches: [{
      time: '2026-12-20T10:00:00Z',
      agentType: 'orchestra:finisher',
      tags: ['SP2', 'S3'],
      isNested: false,
    }],
  });
});

test('a Codex slice reserves its files while an untagged question reserves none', (t) => {
  const codex = { ...LAUNCH, subject: 'orchestra:codex' };
  const dataDir = writeRecord(t, [
    JSON.stringify({ ...codex, description: '[deep] S3 codex: build the reader' }),
    JSON.stringify({ ...codex, description: '[deep] codex: suggest tests for S5' }),
  ]);
  const rows = ['S3', 'S4', 'S5'].map((id) => ({
    id, label: id, waitsFor: [], state: 'open' as const,
    files: [id === 'S5' ? 'other.ts' : 'reader.ts'],
  }));

  assert.deepEqual(getReadyWork(rows, getLaunches(dataDir)), {
    kind: 'read', done: [], ready: [rows[2]],
  });
});

test('leaves out refused launches, other sessions and rows of other hooks', (t) => {
  const dataDir = writeRecord(t, [
    JSON.stringify({ ...LAUNCH, allowed: false, reason: 'over the limit' }),
    JSON.stringify({ ...LAUNCH, sessionId: 's2' }),
    JSON.stringify(RETURN),
    JSON.stringify({ ...LAUNCH, description: '[deep] S4 x' }),
  ]);

  assert.deepEqual(getTagLists(dataDir), [['S4']]);
});

test('marks a launch a subagent made as nested', (t) => {
  const dataDir = writeRecord(t, [JSON.stringify({ ...LAUNCH, callerId: 'a7' })]);

  assert.deepEqual(getLaunches(dataDir).map((launch) => launch.isNested), [true]);
});

test('keeps the id tokens as written, up to the first other word', (t) => {
  const dataDir = writeRecord(t, [
    JSON.stringify({ ...LAUNCH, description: '[deep] S03 SP1, F2: build S5' }),
    JSON.stringify({ ...LAUNCH, description: '[standard] judge R0' }),
  ]);

  assert.deepEqual(getTagLists(dataDir), [['S03', 'SP1', 'F2'], []]);
});

test('gives no id token to a description that does not open with a bracket', (t) => {
  const dataDir = writeRecord(t, [
    JSON.stringify({ ...LAUNCH, description: 'S3 build the reader' }),
    JSON.stringify({ ...LAUNCH, description: '[deep]' }),
  ]);

  assert.deepEqual(getTagLists(dataDir), [[], []]);
});

test('skips a damaged line and reads the rows around it', (t) => {
  const dataDir = writeRecord(t, ['{"hook":', JSON.stringify(LAUNCH)]);

  assert.deepEqual(getTagLists(dataDir), [['SP2', 'S3']]);
});

test('reads no launch when the agent record does not exist yet', (t) => {
  assert.deepEqual(readSessionLaunches(makeTempDir(t), 's1'), { kind: 'read', launches: [] });
});

test('gives the first line of the error for an agent record that cannot be read', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(getAgentsPath(dataDir), { recursive: true });

  const read = readSessionLaunches(dataDir, 's1');

  assert.ok(read.kind === 'unread');
  assert.match(read.cause, /^EISDIR/u);
});

// A data directory whose agent record holds the lines.
function writeRecord(t: TestContext, lines: readonly string[]): string {
  const dataDir = makeTempDir(t);
  const path = getAgentsPath(dataDir);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ lines.join('\n') }\n`);

  return dataDir;
}

// The launches of session s1, failing the test when the record is unread.
function getLaunches(dataDir: string): readonly SessionLaunch[] {
  const read = readSessionLaunches(dataDir, 's1');

  assert.ok(read.kind === 'read');

  return read.launches;
}

function getTagLists(dataDir: string): readonly (readonly string[])[] {
  return getLaunches(dataDir).map((launch) => launch.tags);
}
