import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkFinish } from '../../../../../../hooks/claude/delegator/afk/finish/check-finish.ts';
import {
  getTreeStamp,
} from '../../../../../../hooks/claude/delegator/afk/state/get-tree-stamp.ts';
import { type AfkRun, makeAfkRun } from '../helpers/make-afk-run.ts';
import { writeFinish } from './write-finish.ts';

const TIME = '2026-11-30T12:00:00.000Z';
const PLAN = '2026-11/some-topic';
const LIST = {
  items: [
    {
      id: 'F1',
      text: 'passes',
      criterion: 'A1',
      check: { kind: 'command', command: 'true', limitSeconds: 600 },
    },
    {
      id: 'F2',
      text: 'fails',
      check: { kind: 'command', command: 'echo no; exit 1', limitSeconds: 30 },
    },
    {
      id: 'F3',
      text: 'pushes',
      check: { kind: 'command', command: 'git push', limitSeconds: 600 },
    },
    { id: 'F4', text: 'reads well', check: { kind: 'review', paths: ['docs/**'] } },
  ],
  fences: [{ text: 'leave the docs alone', paths: ['docs/**'] }],
};
const HOLD_ROWS = [
  { kind: 'skip', guard: 'others', command: 'git push', reason: 'r' },
  { kind: 'hold', item: 'F3', row: 1 },
];

test('writes each item\'s outcome with the tree stamp and says the list fails', async (t) => {
  const run = makeAfkRun(t);
  const stamp = getTreeStamp(run.projectRoot);

  writeFinish(run, LIST, HOLD_ROWS);
  const check = await checkFinish(run.state, run.dataDir, TIME);
  const results = {
    checkedAt: TIME,
    stamp,
    items: [
      { id: 'F1', outcome: 'pass', exitCode: 0 },
      { id: 'F2', outcome: 'fail', exitCode: 1, tail: 'no' },
      {
        id: 'F3',
        outcome: 'held',
        tail: 'the guard skips this command, so the finish check does not run it; run it once as '
          + 'a Bash call, which the guard records as a skip row, then hold F3 with record hold F3 '
          + '<row>',
      },
      { id: 'F4', outcome: 'unjudged' },
    ],
  };

  assert.deepEqual(check, { kind: 'checked', list: LIST, results, isDone: false });
  assert.deepEqual(readResults(run), results);
});

test('says the list is done when every item passes or is held', async (t) => {
  const run = makeAfkRun(t);
  const list = { items: [LIST.items[0], LIST.items[2]], fences: [] };

  writeFinish(run, list, HOLD_ROWS);
  const check = await checkFinish(run.state, run.dataDir, TIME);

  assert.equal(check.kind === 'checked' && check.isDone, true);
});

test('refuses a list changed without a revision and writes no results', async (t) => {
  const run = makeAfkRun(t);
  const path = join(run.state.runDirectory, 'finish.json');

  writeFinish(run, LIST);
  writeFileSync(path, readFileSync(path, 'utf8').replace('"true"', '"false"'));

  assert.deepEqual(await checkFinish(run.state, run.dataDir, TIME), {
    kind: 'refused',
    cause: 'finish.json changed after its last revision row 1; record the change with record '
      + 'revise --reason <why>',
  });
  assert.equal(existsSync(join(run.state.runDirectory, 'finish-results.json')), false);
});

test('refuses a list that leaves out a criterion of the run\'s plan', async (t) => {
  const run = makeAfkRun(t, { state: { plan: PLAN, planSource: 'prompt-log' } });
  const directory = join(run.projectRoot, '.yapus', 'plans', PLAN);

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'plan.md'), '## Acceptance\n\n- A1. One.\n- A2. Two.\n');
  writeFinish(run, LIST);

  assert.deepEqual(await checkFinish(run.state, run.dataDir, TIME), {
    kind: 'refused',
    cause: `finish.json leaves out criterion A2 of the plan ${ PLAN }; add an item for it, or `
      + 'remove it with record revise --reason <why> naming A2',
  });
});

test('refuses a run directory with no finish.json', async (t) => {
  const run = makeAfkRun(t);
  const path = join(run.state.runDirectory, 'finish.json');

  assert.deepEqual(await checkFinish(run.state, run.dataDir, TIME), {
    kind: 'refused',
    cause: `${ path } does not exist; write the finish list first`,
  });
});

function readResults(run: AfkRun): unknown {
  return JSON.parse(readFileSync(join(run.state.runDirectory, 'finish-results.json'), 'utf8'));
}
