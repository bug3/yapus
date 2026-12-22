import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getAgentsPath, recordAgentRow,
} from '../../../../../../hooks/claude/orchestra/record-agent-row.ts';
import { readRows } from '../../../../../../hooks/claude/orchestra/report/read-rows.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const HOOKS = join(import.meta.dirname, '../../../../../../hooks');
const MAIN = join(HOOKS, 'claude/orchestra/hybrid/outcome/main.ts');
const JOB = {
  time: 't1', hook: 'codex', sessionId: 's1', subject: 'orchestra:codex', agentId: 'a1',
  use: 'blind-design', model: 'gpt-6.3-astra', effort: 'high', access: 'read',
  status: 'answered', tokens: 41203, durationMs: 84000,
} as const;

function run(dataDir: string, word: string): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [MAIN, dataDir, 's1', 'a1', word], {
    encoding: 'utf8', timeout: 10000,
  });
}

for (const outcome of ['changed', 'found', 'same', 'wrong', 'late']) {
  test(`records ${ outcome } with the use of the ended job`, (t) => {
    const dataDir = makeTempDir(t);

    recordAgentRow(dataDir, JOB);

    const call = run(dataDir, outcome);
    const { rows, skipped } = readRows(readFileSync(getAgentsPath(dataDir), 'utf8'));

    assert.deepEqual([call.status, call.stdout, call.stderr], [0, '', '']);
    assert.equal(skipped, 0);
    assert.deepEqual(rows, [JOB, {
      time: rows[1]?.time, hook: 'outcome', sessionId: 's1', subject: 'orchestra:codex',
      agentId: 'a1', use: 'blind-design', outcome,
    }]);
  });
}

test('rejects an unknown word without appending a row', (t) => {
  const dataDir = makeTempDir(t);

  recordAgentRow(dataDir, JOB);

  assert.equal(run(dataDir, 'maybe').status, 2);
  assert.equal(readFileSync(getAgentsPath(dataDir), 'utf8'), `${ JSON.stringify(JOB) }\n`);
});

test('refuses a job that ended only in another session', (t) => {
  const dataDir = makeTempDir(t);

  recordAgentRow(dataDir, { ...JOB, sessionId: 's2' });

  const call = run(dataDir, 'found');

  assert.equal(call.status, 2);
  assert.equal(call.stderr, 'yapus orchestra hybrid outcome: no Codex job a1 has ended in the '
    + 'agent record\n');
});
