import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  readRunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { getRunState } from '../helpers/make-afk-run.ts';

const STATE = getRunState('/work/app', 's1', '2026-11-30T11:23:04.539Z');

test('reads absent when the session has no state file', (t) => {
  assert.deepEqual(readRunState(makeTempDir(t), 's1'), { kind: 'absent' });
});

test('reads invalid with its path when the file is not JSON', (t) => {
  const { dataDir, path } = writeStateText(t, '{"runId":');

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'invalid', path });
});

test('reads invalid with its path when the file holds no object', (t) => {
  const { dataDir, path } = writeStateText(t, '[]');

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'invalid', path });
});

test('reads invalid when a field is missing', (t) => {
  const rest = Object.entries(STATE).filter(([name]) => name !== 'deadline');
  const { dataDir, path } = writeStateText(t, JSON.stringify(Object.fromEntries(rest)));

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'invalid', path });
});

for (const [name, value] of [
  ['runId', '2026-11-30T11:23:04Z'],
  ['planSource', 'guess'],
  ['endReason', 'crashed'],
  ['launchesBefore', -1],
  ['unchangedStops', 1.5],
  ['nestedSessions', 'yes'],
  ['plan', 3],
  ['recordDirectory', 3],
  ['workRoot', 3],
  ['pluginDataDir', 3],
  ['pluginDataDir', 'plugins/data/autonomia-inline'],
  ['billing', { authMethod: 'claude.ai' }],
  ['startedAt', ''],
  ['deadline', 'tomorrow'],
  ['deadline', '2026-11-30T23:23:04+00:00'],
  ['endedAt', '2026-11-31T00:00:00.000Z'],
] as const) {
  test(`reads invalid when ${ name } is ${ JSON.stringify(value) }`, (t) => {
    const { dataDir, path } = writeStateText(t, JSON.stringify({ ...STATE, [name]: value }));

    assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'invalid', path });
  });
}

test('reads a null plan, text and end as absent', (t) => {
  const written = { ...STATE, plan: 'null', text: 'null', endedAt: 'null', endReason: 'null' };
  const text = JSON.stringify(written).replaceAll('"null"', 'null');
  const { dataDir } = writeStateText(t, text);

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'run', state: STATE });
});

test('reads the record directory the state names', (t) => {
  const state = { ...STATE, recordDirectory: '/home/p/.claude/.yapus/decisions' };
  const { dataDir } = writeStateText(t, JSON.stringify(state));

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'run', state });
});

test('reads a state without a work root with the project root as its work root', (t) => {
  const rest = Object.entries(STATE).filter(([name]) => name !== 'workRoot');
  const { dataDir } = writeStateText(t, JSON.stringify(Object.fromEntries(rest)));

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'run', state: STATE });
});

test('reads the work root the state names', (t) => {
  const state = { ...STATE, workRoot: '/work/app-worktree' };
  const { dataDir } = writeStateText(t, JSON.stringify(state));

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'run', state });
});

test('reads the plugin data directory the state names', (t) => {
  const state = { ...STATE, pluginDataDir: '/home/p/.claude/plugins/data/autonomia-inline' };
  const { dataDir } = writeStateText(t, JSON.stringify(state));

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'run', state });
});

test('reads invalid when the plugin data directory is missing', (t) => {
  const rest = Object.entries(STATE).filter(([name]) => name !== 'pluginDataDir');
  const { dataDir, path } = writeStateText(t, JSON.stringify(Object.fromEntries(rest)));

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'invalid', path });
});

test('reads a state without API steps as 0 API steps', (t) => {
  const rest = Object.entries(STATE).filter(([name]) => name !== 'apiSteps');
  const { dataDir } = writeStateText(t, JSON.stringify(Object.fromEntries(rest)));

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'run', state: { ...STATE, apiSteps: 0 } });
});

test('reads the 3 API steps the state names', (t) => {
  const state = { ...STATE, apiSteps: 3 };
  const { dataDir } = writeStateText(t, JSON.stringify(state));

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'run', state });
});

test('reads invalid when the API steps are -1', (t) => {
  const { dataDir, path } = writeStateText(t, JSON.stringify({ ...STATE, apiSteps: -1 }));

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'invalid', path });
});

test('reads invalid when the API steps are the text 2', (t) => {
  const { dataDir, path } = writeStateText(t, JSON.stringify({ ...STATE, apiSteps: '2' }));

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'invalid', path });
});

function writeStateText(t: TestContext, text: string): { dataDir: string; path: string } {
  const dataDir = makeTempDir(t);
  const path = join(dataDir, 'sessions', 's1', 'autonomia', 'afk.json');

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);

  return { dataDir, path };
}
