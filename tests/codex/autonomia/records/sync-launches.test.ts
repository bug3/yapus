import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  syncLaunches,
} from '../../../../hooks/codex/autonomia/afk/records/sync-launches.ts';
import { ledger, reserve } from '../../../../hooks/codex/orchestra/jobs/ledger.ts';
import type { Hook } from '../../../../hooks/codex/session/read-hook.ts';
import { readRecord } from '../../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../../hooks/shared/files/write-record.ts';
import { parseLines } from '../../../../hooks/shared/handoff/session-log.ts';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import { getSettingPath } from '../../../../hooks/shared/settings/resolve-setting.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';

const SESSION = 'codex-session';
const JOB = { role: 'builder', generation: 1, tree: 'a', limit: 2, capacity: 2 };

test('records a job from its reservation and takes back the one whose start failed', (t) => {
  const home = makeTempDir(t);
  const state = join(home, 'state');
  const hook: Hook = {
    env: {}, input: {}, plugin: 'autonomia', version: '1.0.0', dependencies: [], root: home, home,
    session: SESSION, event: 'Stop', initial: home, runtime: join(home, 'runtime'),
  };
  const directory = join(hook.runtime, 'orchestra');
  const read = (): readonly unknown[] => [
    parseLines(readFileSync(getSettingPath(state, { plugin: 'orchestra', name: 'agents.jsonl' }),
      'utf8')).map((row) => row.description),
    readFileSync(getSettingPath(state, { plugin: 'orchestra', name: 'launches.log' }, SESSION),
      'utf8'),
  ];

  reserve(directory, { ...JOB, slice: 'S1', call: 'kept' });
  reserve(directory, { ...JOB, slice: 'S2', call: 'failed', paths: ['b'] });
  syncLaunches(hook, state);
  assert.deepEqual(read(), [['[codex] S1', '[codex] S2'], '+\n+\n']);

  const saved = readRecord(ledger(directory));
  const jobs: readonly unknown[] = Array.isArray(saved.jobs) ? saved.jobs : [];
  const [kept, failed] = jobs;

  assert.ok(isRecord(failed));
  // The ledger as a refund leaves it.
  writeRecord(ledger(directory), {
    ...saved, jobs: [kept], failedStarts: [{ ...failed, state: 'failed' }],
  });
  syncLaunches(hook, state);
  assert.deepEqual(read(), [['[codex] S1'], '+\n']);
});
