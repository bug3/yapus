import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  readRunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { getRunState } from '../../../shared/afk/helpers/make-afk-run.ts';

const START = '2026-11-30T11:23:04.539Z';
const ACTIVE = getRunState('/work/app', 's1', START);
const ENDED = {
  ...ACTIVE,
  plan: '2026-11/autonomous-work_afk',
  planSource: 'prompt-log',
  text: 'finish S1 to S3; leave docs/ alone',
  billing: { authMethod: 'api-key', apiProvider: 'bedrock' },
  nestedSessions: false,
  apiSteps: 3,
  unchangedStops: 3,
  endedAt: '2026-11-30T20:00:00.000Z',
  endReason: 'finished',
} as const;

test('reads back an active run with its absent values equal', (t) => {
  const dataDir = makeTempDir(t);

  writeRunState(dataDir, 's1', ACTIVE);

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'run', state: ACTIVE });
});

test('reads back an ended run with a plan and a text equal', (t) => {
  const dataDir = makeTempDir(t);

  writeRunState(dataDir, 's1', ENDED);

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'run', state: ENDED });
});

test('replaces the state written before', (t) => {
  const dataDir = makeTempDir(t);

  writeRunState(dataDir, 's1', ACTIVE);
  writeRunState(dataDir, 's1', ENDED);

  assert.deepEqual(readRunState(dataDir, 's1'), { kind: 'run', state: ENDED });
});

test('creates the sessions directory and returns the path, leaving no other file', (t) => {
  const dataDir = makeTempDir(t);
  const path = writeRunState(dataDir, 's1', ACTIVE);

  assert.deepEqual(
    [path, readdirSync(join(dataDir, 'sessions', 's1', 'autonomia'))],
    [join(dataDir, 'sessions', 's1', 'autonomia', 'afk.json'), ['afk.json']],
  );
});

test('leaves the absent values out of the file', (t) => {
  const dataDir = makeTempDir(t);
  const path = writeRunState(dataDir, 's1', ACTIVE);
  const written: unknown = JSON.parse(readFileSync(path, 'utf8'));

  assert.deepEqual(
    ['plan', 'text', 'endedAt', 'endReason']
      .filter((name) => typeof written === 'object' && written !== null && name in written),
    [],
  );
});
