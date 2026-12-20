import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  checkFinish,
  type FinishCheck,
} from '../../../../../../hooks/claude/autonomia/afk/finish/check-finish.ts';
import {
  appendRunRow,
} from '../../../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import { applyRecord } from '../../../../../../hooks/claude/autonomia/afk/record/apply-record.ts';
import {
  readRunRows,
} from '../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import { hashText } from '../../../../../../hooks/shared/files/hash-text.ts';
import {
  getTreeStamp,
} from '../../../../../../hooks/shared/afk/restore/get-tree-stamp.ts';
import type {
  RunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { type AfkRun, makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';
import { makeLandingRun } from '../helpers/make-landing-run.ts';
import { writeFinish } from './write-finish.ts';

const TIME = '2026-11-30T12:00:00.000Z';
const TIME_AFTER = '2026-11-30T12:00:01.000Z';
const PLAN = '2026-11/some-topic';
const LANDING = 'feat/landing';
const REVIEW = { id: 'F1', text: 'reads well', check: { kind: 'review', paths: ['docs/**'] } };
const PASSING = { id: 'F1', text: 'passes', check: { kind: 'command', command: 'true' } };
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
const ASK = {
  kind: 'ask',
  items: ['F2'],
  question: 'Which format?',
  reason: 'plan.md:7',
} as const;

test('writes each item\'s outcome with the tree stamp and says the list fails', async (t) => {
  const run = makeAfkRun(t);
  const stamp = getTreeStamp(run.projectRoot);

  writeFinish(run, LIST, HOLD_ROWS);
  const check = await checkFinish(run.state, { dataDir: run.dataDir, time: TIME });
  const results = {
    checkedAt: TIME,
    lastRow: 3,
    stamp,
    items: [
      { id: 'F1', outcome: 'pass', exitCode: 0 },
      { id: 'F2', outcome: 'fail', exitCode: 1, tail: 'no' },
      {
        id: 'F3',
        outcome: 'held',
        tail: 'row 1 records this command as a step the guard skipped, so the finish check does '
          + 'not run it; hold F3 with record hold F3 1',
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
  const check = await checkFinish(run.state, { dataDir: run.dataDir, time: TIME });

  assert.equal(check.kind === 'checked' && check.isDone, true);
});

test('says the list is not done while a live ask holds a failing item', async (t) => {
  const run = makeAfkRun(t);
  const list = { items: [LIST.items[0], LIST.items[1]], fences: [] };

  writeFinish(run, list);
  appendRunRow(run.state.runDirectory, ASK, TIME);
  const check = await checkFinish(run.state, { dataDir: run.dataDir, time: TIME });

  assert.ok(check.kind === 'checked');
  assert.deepEqual(
    [check.results.items.map(({ outcome }) => outcome), check.isDone],
    [['pass', 'asked'], false],
  );
});

test('writes the number of the last row it read as lastRow', async (t) => {
  const run = makeAfkRun(t);

  writeFinish(run, { items: [PASSING], fences: [] }, HOLD_ROWS.slice(0, 1));
  const check = await checkFinish(run.state, { dataDir: run.dataDir, time: TIME });

  assert.ok(check.kind === 'checked');
  assert.equal(check.results.lastRow, 2);
});

test('keeps the check\'s start as checkedAt when a row it read holds a later time', async (t) => {
  const run = makeAfkRun(t);

  writeFinish(run, { items: [PASSING], fences: [] });
  appendRunRow(run.state.runDirectory, { kind: 'reply' }, TIME_AFTER);
  const check = await checkFinish(run.state, { dataDir: run.dataDir, time: TIME });

  assert.ok(check.kind === 'checked');
  assert.equal(check.results.checkedAt, TIME);
});

test('judges and runs each command in git\'s environment as the run sees it', async (t) => {
  const run = makeAfkRun(t);
  const kept = process.env.GIT_DIR;
  const command = 'git rev-parse --is-inside-work-tree';

  t.after(() => {
    if (kept === undefined) {
      delete process.env.GIT_DIR;
    } else {
      process.env.GIT_DIR = kept;
    }
  });
  writeFinish(run, {
    items: [{ id: 'F1', text: 'in the repository', check: { kind: 'command', command } }],
    fences: [],
  });
  process.env.GIT_DIR = join(run.projectRoot, 'no-such-git-directory');
  const check = await checkFinish(run.state, { dataDir: run.dataDir, time: TIME });

  assert.deepEqual(check.kind === 'checked' ? check.results.items : check, [
    { id: 'F1', outcome: 'pass', exitCode: 0, tail: 'true' },
  ]);
});

test('holds an item revised to a skipped MCP call once a finish check guards it', async (t) => {
  const run = makeAfkRun(t);
  const call = 'mcp__shop__create_order {"item":"book"}';
  const hold = { kind: 'hold', item: 'F1', row: 1 } as const;
  const failing = { kind: 'command', command: 'exit 1', limitSeconds: 60 };

  writeFinish(run, { items: [{ id: 'F1', text: 'ordered', check: failing }], fences: [] }, [
    { kind: 'skip', guard: 'money', command: call, reason: 'r' },
  ]);
  await checkFinish(run.state, { dataDir: run.dataDir, time: '2026-11-30T12:00:00.000Z' });
  writeFileSync(join(run.state.runDirectory, 'finish.json'), JSON.stringify({
    items: [{ id: 'F1', text: 'ordered', check: { ...failing, command: call } }],
    fences: [],
  }));
  applyRecord(run.state, { kind: 'revise', reason: 'the order is the step' }, TIME_AFTER);
  const early = applyRecord(run.state, hold, TIME_AFTER);
  const guarded = await checkFinish(run.state, {
    dataDir: run.dataDir,
    time: '2026-11-30T12:00:02.000Z',
  });
  const recorded = applyRecord(run.state, hold, TIME_AFTER);
  const held = await checkFinish(run.state, {
    dataDir: run.dataDir,
    time: '2026-11-30T12:00:03.000Z',
  });

  assert.deepEqual(
    [early.kind, getOutcome(guarded), recorded.kind, getOutcome(held)],
    ['failure', 'guarded', 'text', 'held'],
  );
});

test('refuses a list changed without a revision and writes no results', async (t) => {
  const run = makeAfkRun(t);
  const path = join(run.state.runDirectory, 'finish.json');

  writeFinish(run, LIST);
  writeFileSync(path, readFileSync(path, 'utf8').replace('"true"', '"false"'));

  assert.deepEqual(await checkFinish(run.state, { dataDir: run.dataDir, time: TIME }), {
    kind: 'refused',
    cause: 'finish.json changed after its last revision row 1; record the change with record '
      + 'revise --reason <why>',
  });
  assert.equal(existsSync(join(run.state.runDirectory, 'finish-results.json')), false);
});

test('refuses a list whose goals differ from those of revision 0', async (t) => {
  const run = makeAfkRun(t);
  const { runDirectory } = run.state;
  const list = { items: [PASSING], fences: [] };
  const first = JSON.stringify({ goals: [{ id: 'G1', text: 'one' }], ...list });
  const text = JSON.stringify({ goals: [{ id: 'G1', text: 'two' }], ...list });

  writeFileSync(join(runDirectory, 'finish.json'), text);
  appendRunRow(runDirectory, { kind: 'revision', hash: 'h', reason: 'r0', list: first }, TIME);
  appendRunRow(runDirectory, { kind: 'revision', hash: hashText(text), reason: 'r1' }, TIME);

  assert.deepEqual(await checkFinish(run.state, { dataDir: run.dataDir, time: TIME }), {
    kind: 'refused',
    cause: 'finish.json changes the goals of revision 0 (row 1); put them back as revision 0 has '
      + 'them, since the goals stay as the handover gave them',
  });
});

test('refuses a list that leaves out a criterion of the run\'s plan', async (t) => {
  const run = makeAfkRun(t, { state: { plan: PLAN, planSource: 'prompt-log' } });
  const directory = join(run.projectRoot, '.yapus', 'plans', PLAN);

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'plan.md'), '## Acceptance\n\n- A1. One.\n- A2. Two.\n');
  writeFinish(run, LIST);

  assert.deepEqual(await checkFinish(run.state, { dataDir: run.dataDir, time: TIME }), {
    kind: 'refused',
    cause: `finish.json leaves out criterion A2 of the plan ${ PLAN }; add an item for it, or `
      + 'remove it with record revise --reason <why> naming A2',
  });
});

test('refuses a list that leaves out a criterion of the master plan', async (t) => {
  const run = makeAfkRun(t, { state: { plan: PLAN, planSource: 'master' } });

  writePlan(run, '## Acceptance\n\n- A1. One.\n- A2. Two.\n\n## Sub-plans\n\n| SP1 |\n');
  writeFinish(run, LIST);

  assert.deepEqual(await checkFinish(run.state, { dataDir: run.dataDir, time: TIME }), {
    kind: 'refused',
    cause: `finish.json leaves out criterion A2 of the plan ${ PLAN }; add an item for it, or `
      + 'remove it with record revise --reason <why> naming A2',
  });
});

test('does not hold a list to a candidate plan none of its items takes', async (t) => {
  const run = makeAfkRun(t, { state: { plan: PLAN, planSource: 'candidate' } });

  writePlan(run, '## Acceptance\n\n- A1. One.\n- A2. Two.\n- A3. Three.\n');
  writeFinish(run, {
    items: [{ id: 'F1', text: 'passes', check: { kind: 'command', command: 'true' } }],
    fences: [],
  });

  const check = await checkFinish(run.state, { dataDir: run.dataDir, time: TIME });

  assert.equal(check.kind, 'checked');
});

test('holds a list to a candidate plan once an item names one of its criteria', async (t) => {
  const run = makeAfkRun(t, { state: { plan: PLAN, planSource: 'candidate' } });

  writePlan(run, '## Acceptance\n\n- A1. One.\n- A2. Two.\n');
  writeFinish(run, LIST);

  assert.deepEqual(await checkFinish(run.state, { dataDir: run.dataDir, time: TIME }), {
    kind: 'refused',
    cause: `finish.json leaves out criterion A2 of the plan ${ PLAN }; add an item for it, or `
      + 'remove it with record revise --reason <why> naming A2',
  });
});

test('checks a two-root run\'s commands and tree stamp in its work root', async (t) => {
  const run = makeAfkRun(t, { worktreeBranch: 'work' });
  const list = {
    items: [{
      id: 'F1',
      text: 'the file is there',
      check: { kind: 'command', command: 'test -f only-here.txt', limitSeconds: 60 },
    }],
    fences: [],
  };

  writeFileSync(join(run.workRoot, 'only-here.txt'), 'x\n');
  writeFinish(run, list);
  const check = await checkFinish(run.state, { dataDir: run.dataDir, time: TIME });

  assert.deepEqual(check, {
    kind: 'checked',
    list,
    results: {
      checkedAt: TIME,
      lastRow: 1,
      stamp: getTreeStamp(run.workRoot),
      items: [{ id: 'F1', outcome: 'pass', exitCode: 0 }],
    },
    isDone: true,
  });
  assert.notEqual(getTreeStamp(run.workRoot), getTreeStamp(run.projectRoot));
});

test('passes a review of a named branch elsewhere on its approved diff', async (t) => {
  const run = makeLandingRun(t, LANDING);

  writeLandingWork(run.landingRoot);
  writeFinish(run, { branch: LANDING, items: [REVIEW], fences: [] });
  approveJudged(run.state);
  const check = await checkFinish(run.state, { dataDir: run.dataDir, time: TIME });

  assert.deepEqual(check.kind === 'checked' ? check.results.items : check, [
    { id: 'F1', outcome: 'pass' },
  ]);
});

test('passes a master plan\'s review on the work root\'s approved diff', async (t) => {
  const run = makeLandingRun(t, LANDING);
  const state = { ...run.state, plan: PLAN, planSource: 'master' } as const;

  writePlan(run, '## Acceptance\n\n- A1. One.\n\n## Sub-plans\n\n| SP1 |\n');
  writeLandingWork(run.landingRoot);
  mkdirSync(join(run.projectRoot, 'docs'));
  writeFileSync(join(run.projectRoot, 'docs', 'guide.md'), 'in the work root\n');
  writeFinish(run, { branch: LANDING, items: [{ ...REVIEW, criterion: 'A1' }], fences: [] });
  approveJudged(state);
  const check = await checkFinish(state, { dataDir: run.dataDir, time: TIME });

  assert.deepEqual(check.kind === 'checked' ? check.results.items : check, [
    { id: 'F1', outcome: 'pass' },
  ]);
});

test('writes another stamp after a change only in the named branch\'s worktree', async (t) => {
  const run = makeLandingRun(t, LANDING);

  writeFinish(run, { branch: LANDING, items: [PASSING], fences: [] });
  const before = await checkFinish(run.state, { dataDir: run.dataDir, time: TIME });

  writeFileSync(join(run.landingRoot, 'work.md'), 'changed\n');
  const after = await checkFinish(run.state, { dataDir: run.dataDir, time: TIME_AFTER });

  assert.notEqual(getStamp(after), getStamp(before));
});

test('writes another stamp after a named branch checked out nowhere moves', async (t) => {
  const run = makeLandingRun(t, LANDING);

  runGit(['worktree', 'remove', run.landingRoot], run.workRoot);
  writeFinish(run, { branch: LANDING, items: [PASSING], fences: [] });
  const before = await checkFinish(run.state, { dataDir: run.dataDir, time: TIME });
  const tip = runGit(
    ['commit-tree', `${ LANDING }^{tree}`, '-p', LANDING, '-m', 'work'],
    run.workRoot,
  );

  runGit(['update-ref', `refs/heads/${ LANDING }`, tip.trim()], run.workRoot);
  const after = await checkFinish(run.state, { dataDir: run.dataDir, time: TIME_AFTER });

  assert.notEqual(getStamp(after), getStamp(before));
});

test('writes the work root\'s tree stamp alone when no branch is named', async (t) => {
  const run = makeLandingRun(t, LANDING);

  writeFileSync(join(run.landingRoot, 'work.md'), 'changed\n');
  writeFinish(run, { items: [PASSING], fences: [] });
  const check = await checkFinish(run.state, { dataDir: run.dataDir, time: TIME });

  assert.equal(getStamp(check), getTreeStamp(run.workRoot));
});

test('refuses a run directory with no finish.json', async (t) => {
  const run = makeAfkRun(t);
  const path = join(run.state.runDirectory, 'finish.json');

  assert.deepEqual(await checkFinish(run.state, { dataDir: run.dataDir, time: TIME }), {
    kind: 'refused',
    cause: `${ path } does not exist; write the finish list first`,
  });
});

function writePlan(run: AfkRun, text: string): void {
  const directory = join(run.projectRoot, '.yapus', 'plans', PLAN);

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'plan.md'), text);
}

// The work of a run on a branch in another worktree: a commit of the guide
// there, then a note left uncommitted.
function writeLandingWork(root: string): void {
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs', 'guide.md'), 'committed\n');
  runGit(['add', '--all'], root);
  runGit(['commit', '--quiet', '--message', 'work'], root);
  writeFileSync(join(root, 'docs', 'notes.md'), 'uncommitted\n');
}

// Judges F1 with record judge, then appends the APPROVE verdict row of the
// hash the judge row holds, as the reviewer's return records it.
function approveJudged(state: RunState): void {
  assert.equal(applyRecord(state, { kind: 'judge', item: 'F1' }, TIME).kind, 'text');
  const judged = readRunRows(state.runDirectory).findLast(({ kind }) => kind === 'judge');
  const verdict = {
    n: Number(judged?.n) + 1,
    time: TIME,
    kind: 'verdict',
    item: 'F1',
    verdict: 'APPROVE',
    hash: judged?.fields.hash,
    agentId: 'a1',
  };
  const path = join(state.runDirectory, 'record.jsonl');

  writeFileSync(path, `${ readFileSync(path, 'utf8') }${ JSON.stringify(verdict) }\n`);
}

function readResults(run: AfkRun): unknown {
  return JSON.parse(readFileSync(join(run.state.runDirectory, 'finish-results.json'), 'utf8'));
}

function getStamp(check: FinishCheck): string {
  return check.kind === 'checked' ? check.results.stamp : check.kind;
}

function getOutcome(check: FinishCheck): string | undefined {
  switch (check.kind) {
    case 'busy':
      return check.kind;
    case 'refused':
      return check.cause;
    case 'checked':
      return check.results.items[0]?.outcome;
  }
}
