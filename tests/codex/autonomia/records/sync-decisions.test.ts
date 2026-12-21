import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  reportIds,
  syncDecisions,
} from '../../../../hooks/codex/autonomia/afk/records/sync-decisions.ts';
import type { Hook } from '../../../../hooks/codex/session/read-hook.ts';
import { readDecisionRows } from '../../../../hooks/shared/decisions/read-decision-rows.ts';
import { decisionsDirectory } from '../../../../hooks/shared/store/layout/machine-store.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../helpers/make-temp-repo.ts';

const SESSION = 'codex-session';
const RUN_ID = '2026-12-20T08-00-00Z';
const DECISION = {
  n: 1, time: '2026-12-20T08:10:00.000Z', kind: 'decision', subject: 'name', choice: 'parse',
  reason: 'plan', source: 'project',
};

test('keeps a decision under the primary checkout the decision record knows', (t) => {
  const repo = realpathSync(makeTempRepo(t));
  const home = realpathSync(makeTempDir(t));
  const initial = join(repo, 'packages/app');
  const runDirectory = join(home, 'run');

  mkdirSync(initial, { recursive: true });
  mkdirSync(runDirectory);
  writeFileSync(join(runDirectory, 'record.jsonl'), `${ JSON.stringify(DECISION) }\n`);

  const hook: Hook = {
    env: { PATH: process.env.PATH, HOME: home }, input: {}, plugin: 'autonomia', version: '1.0.0',
    dependencies: [], root: repo, home, session: SESSION, event: 'Stop', initial,
    runtime: join(home, 'runtime'),
  };
  const run = {
    runId: RUN_ID, runDirectory, projectRoot: initial, workRoot: initial,
    deadline: '2026-12-20T09:00:00.000Z',
  };
  const { lines } = syncDecisions(hook, run);
  const { rows } = readDecisionRows(decisionsDirectory(home));

  assert.deepEqual(syncDecisions(hook, run).lines, lines);
  assert.partialDeepStrictEqual(rows, [{ kind: 'model', project: repo, runRow: 1 }]);
  assert.deepEqual([...reportIds(home, SESSION, run)], [[1, rows[0]?.id]]);
});
