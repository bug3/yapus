import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { type TestContext, test } from 'node:test';
import { checkFinish } from '../../../../../../hooks/claude/autonomia/afk/finish/check-finish.ts';
import {
  appendRunRow,
} from '../../../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import {
  applyRecord,
  type Recorded,
  recordLimit,
} from '../../../../../../hooks/claude/autonomia/afk/record/apply-record.ts';
import {
  appendDecisionRow,
} from '../../../../../../hooks/shared/decisions/append-decision-row.ts';
import {
  readDecisionRows,
} from '../../../../../../hooks/shared/decisions/read-decision-rows.ts';
import {
  getRestoreTreeRef,
} from '../../../../../../hooks/claude/autonomia/afk/record/get-judge-diff.ts';
import {
  hashReview,
} from '../../../../../../hooks/claude/autonomia/afk/record/judge/hash-review.ts';
import { hashText } from '../../../../../../hooks/shared/files/hash-text.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { type AfkRun, makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';
import { type LandingRun, makeLandingRun } from '../helpers/make-landing-run.ts';

const MODULE = join(
  import.meta.dirname,
  '..', '..', '..', '..', '..', '..',
  'hooks/claude/autonomia/afk/record/apply-record.ts',
);
// How long the other writer holds the lock after the record call started,
// past the moment the call read the record when it reads it before the lock.
const HOLD_MS = 300;
const POLL_MS = 20;
const TIME = '2026-11-30T12:00:00.000Z';
const TIME_BEFORE = '2026-11-30T11:59:59.000Z';
const TIME_AFTER = '2026-11-30T12:00:01.000Z';
const TIME_LATEST = '2026-11-30T12:00:02.000Z';
const LANDING = 'feat/landing';
const PLAN = '2026-12/work';
const MASTER_PLAN = '# Plan: work\n\n## Sub-plans\n\n| Id | Branch |\n|---|---|\n'
  + '| SP1 | `feat/landing` |\n';
const FINISH = {
  items: [
    { id: 'F1', text: 'the tests pass', check: { kind: 'command', command: 'npm test' } },
    { id: 'F2', text: 'the guide reads well', check: { kind: 'review', paths: ['docs/**'] } },
    { id: 'F3', text: 'nothing to read', check: { kind: 'review', paths: [] } },
    { id: 'F4', text: 'the branch is pushed', check: { kind: 'command', command: 'git push' } },
    { id: 'F5', text: 'the cache is gone', check: { kind: 'command', command: 'rm -rf big' } },
  ],
  fences: [],
};
const QUICK_CHECK = { kind: 'command', command: 'true' } as const;
// A finish list with one goal, as revision 0 records it, and revision 1,
// which changes the command of F1.
const GOAL_LIST = '{\n'
  + '  "goals": [{ "id": "G1", "text": "the help names the option" }],\n'
  + '  "items": [\n'
  + '    { "id": "F1", "text": "t", "check": { "kind": "command", "command": "true" } }\n'
  + '  ],\n'
  + '  "fences": []\n'
  + '}\n';
const CHANGED_LIST = '{\n'
  + '  "goals": [{ "id": "G1", "text": "the help names the option" }],\n'
  + '  "items": [\n'
  + '    { "id": "F1", "text": "t", "check": { "kind": "command", "command": "ls" } }\n'
  + '  ],\n'
  + '  "fences": []\n'
  + '}\n';
// CHANGED_LIST with a fence added.
const FENCED_LIST = '{\n'
  + '  "goals": [{ "id": "G1", "text": "the help names the option" }],\n'
  + '  "items": [\n'
  + '    { "id": "F1", "text": "t", "check": { "kind": "command", "command": "ls" } }\n'
  + '  ],\n'
  + '  "fences": [{ "text": "leave the site alone", "paths": ["site/**"] }]\n'
  + '}\n';
const GOALS = [{ id: 'G1', text: 'the help names the option' }];
const START_CRITERION = 'Every goal in the goals of finish.json is reached when every item '
  + 'passes; REWORK names each goal that a list where every item passes can leave unreached, '
  + 'and each goal of the supplied handover text missing from the goals, with that counter '
  + 'example. A goal that asks for the run\'s time, such as to go on with other work in the time '
  + 'left, is reached only with an item whose check is {"kind":"time-used"}.';
const REVISION_CRITERION = 'After this revision every goal in the goals of finish.json is still '
  + 'reached when every item passes; REWORK names each goal that a removed or changed item or '
  + 'fence, a changed branch or a changed order of the command items lets the list pass without, '
  + 'with that counter example. A goal that asks for the run\'s time, such as to go on with other '
  + 'work in the time left, is reached only with an item whose check is {"kind":"time-used"}.';
const DIRECTION = {
  stand: 'G1 is half built',
  spent: 'G1: 30',
  drift: 'none',
  next: 'start S3',
} as const;
const WEEK_LINES = [
  'Current week (all models): 31% used, resets Dec 24',
  'Current week (Opus): 12% used, resets Dec 24',
];
const GUARD_ROWS = [
  { kind: 'skip', guard: 'others', command: 'git push', reason: 'leaves the machine' },
  { kind: 'refuse', guard: 'no-backup', cause: 'size', command: 'rm -rf big', reason: 'r' },
  { kind: 'refuse', guard: 'no-backup', cause: 'critical-path', command: 'rm -rf ~', reason: 'r' },
  { kind: 'refuse', guard: 'no-backup', cause: 'not-literal', command: 'rm "$X"', reason: 'r' },
  { kind: 'refuse', guard: 'no-backup', cause: 'extract-target', command: 'tar -x', reason: 'r' },
  { kind: 'question', text: 'Which format?', options: ['JSON', 'YAML'] },
];
// The last finish check: F1's check ran and failed, F4's the guard skipped,
// F5 is already held, which only a guarded item is.
const RESULTS = {
  checkedAt: TIME,
  stamp: 'abc',
  items: [
    { id: 'F1', outcome: 'fail', exitCode: 1 },
    { id: 'F2', outcome: 'unjudged' },
    { id: 'F3', outcome: 'unjudged' },
    { id: 'F4', outcome: 'guarded', tail: 'skipped' },
    { id: 'F5', outcome: 'held', tail: 'copies too large' },
  ],
};
const DECISION = {
  source: 'recommendation',
  subject: 'the config format',
  choice: 'JSON',
  reason: 'the project reads JSON already',
  wayBack: 'revert the commit',
  publicInterface: false,
} as const;
const ASK = {
  items: ['F1', 'F2'],
  question: 'Is the README sentence approved?',
  reason: 'plan.md:42 leaves the sentence to the person',
} as const;

test('appends a decision row with every field and names its number', (t) => {
  const run = makeRun(t);
  const recorded = applyRecord(run.state, { kind: 'decide', ...DECISION, question: 6 }, TIME);

  assert.deepEqual(recorded, {
    kind: 'text',
    text: "recorded decision row 7 and row 2026-11:1 of the person's decision record\n",
  });
  assert.deepEqual(readRows(run).at(-1), {
    n: 7,
    time: TIME,
    kind: 'decision',
    ...DECISION,
    question: 6,
  });
});

test('writes a model row of the decision with the question row\'s text into the record', (t) => {
  const run = makeRun(t);

  applyRecord(run.state, { kind: 'decide', ...DECISION, question: 6 }, TIME);

  assert.deepEqual(readDecisionRows(String(run.state.recordDirectory)), {
    rows: [
      {
        id: '2026-11:1',
        n: 1,
        time: TIME,
        kind: 'model',
        project: run.projectRoot,
        session: run.sessionId,
        run: run.state.runId,
        runRow: 7,
        subject: DECISION.subject,
        choice: DECISION.choice,
        reason: DECISION.reason,
        source: DECISION.source,
        question: 'Which format?',
      },
    ],
    unreadable: 0,
  });
});

test('writes a model row with no question for a decision that answers none', (t) => {
  const run = makeRun(t);

  applyRecord(run.state, { kind: 'decide', ...DECISION }, TIME);
  applyRecord(run.state, { kind: 'decide', ...DECISION, source: 'plan' }, TIME);
  const { rows } = readDecisionRows(String(run.state.recordDirectory));

  assert.deepEqual(
    rows.map((row) => [row.id, row.kind === 'model' ? [row.runRow, row.source] : []]),
    [['2026-11:1', [7, 'recommendation']], ['2026-11:2', [8, 'plan']]],
  );
  assert.deepEqual(rows.map((row) => 'question' in row), [false, false]);
});

test('writes the precedent ids into the decision row and its source into the model row', (t) => {
  const run = makeRun(t);
  const directory = String(run.state.recordDirectory);
  const precedents = ['2026-11:4', '2026-11:1'];

  writePrecedents(directory, run.projectRoot);
  const recorded = applyRecord(
    run.state,
    { kind: 'decide', ...DECISION, source: 'precedent', precedents },
    TIME,
  );

  assert.deepEqual(recorded, {
    kind: 'text',
    text: "recorded decision row 7 and row 2026-11:6 of the person's decision record\n",
  });
  assert.deepEqual(readRows(run).at(-1), {
    n: 7,
    time: TIME,
    kind: 'decision',
    ...DECISION,
    source: 'precedent',
    precedents,
  });
  assert.deepEqual(
    readDecisionRows(directory).rows.map((row) => [row.id, row.kind === 'model' && row.source]),
    [
      ['2026-11:1', false],
      ['2026-11:2', 'recommendation'],
      ['2026-11:3', false],
      ['2026-11:4', false],
      ['2026-11:5', false],
      ['2026-11:6', 'precedent'],
    ],
  );
});

test('refuses precedents the search cannot show and writes no row', (t) => {
  const run = makeRun(t);
  const directory = String(run.state.recordDirectory);
  const precedents = [
    '2026-11:1', '2026-11:2', '2026-11:3', '2026-11:4', '2026-11:5', '2026-11:9',
  ];

  writePrecedents(directory, run.projectRoot);
  const month = readFileSync(join(directory, '2026-11.jsonl'), 'utf8');
  const recorded = applyRecord(
    run.state,
    { kind: 'decide', ...DECISION, source: 'precedent', precedents },
    TIME,
  );

  assert.deepEqual(recorded, {
    kind: 'failure',
    detail: 'the search of the decision record shows no row 2026-11:2, 2026-11:3, 2026-11:5, '
      + '2026-11:9; give as precedents only ids that record search printed',
  });
  assert.deepEqual(
    [readRows(run).length, readFileSync(join(directory, '2026-11.jsonl'), 'utf8')],
    [6, month],
  );
});

test('refuses a decision by precedents in a run whose state names no record directory', (t) => {
  const run = makeRun(t);
  const state = { ...run.state, recordDirectory: undefined };
  const request = {
    kind: 'decide', ...DECISION, source: 'precedent', precedents: ['2026-11:1'],
  } as const;

  assert.deepEqual(applyRecord(state, request, TIME), {
    kind: 'failure',
    detail: 'the run state names no decision record directory, since the run was started '
      + 'by an older version or while HOME is not set or not an absolute path, or '
      + 'CLAUDE_CONFIG_DIR is set and not an absolute path; decide without precedents',
  });
  assert.equal(readRows(run).length, 6);
});

test('refuses a decision by precedents when a month file of the record cannot be read', (t) => {
  const run = makeRun(t);
  const directory = String(run.state.recordDirectory);
  const request = {
    kind: 'decide', ...DECISION, source: 'precedent', precedents: ['2026-11:1'],
  } as const;

  mkdirSync(join(directory, '2026-11.jsonl'), { recursive: true });
  const recorded = applyRecord(run.state, request, TIME);

  assert.ok(recorded.kind === 'failure');
  assert.match(
    recorded.detail,
    new RegExp(`^cannot read the decision record in ${ RegExp.escape(directory) }: .+; decide `
      + 'without precedents$', 'u'),
  );
  assert.equal(readRows(run).length, 6);
});

test('refuses a decision whose question row is not a question', (t) => {
  const run = makeRun(t);

  assert.deepEqual(applyRecord(run.state, { kind: 'decide', ...DECISION, question: 1 }, TIME), {
    kind: 'failure',
    detail: "row 1 is not a question row; name the question's row",
  });
  assert.equal(readRows(run).length, 6);
  assert.equal(existsSync(String(run.state.recordDirectory)), false);
});

test('keeps the decision row and fails naming it when the record cannot be written', (t) => {
  const run = makeRun(t);
  const directory = String(run.state.recordDirectory);

  writeFileSync(directory, 'a file where the record directory should be\n');
  const recorded = applyRecord(run.state, { kind: 'decide', ...DECISION }, TIME);

  assert.ok(recorded.kind === 'failure');
  assert.match(
    recorded.detail,
    new RegExp('^recorded decision row 7 in the run\'s record alone, not in the person\'s '
      + `decision record: cannot write the decision record in ${ RegExp.escape(directory) }: `
      + '.+; the report lists the decision, go on$', 'u'),
  );
  assert.deepEqual(readRows(run).at(-1), { n: 7, time: TIME, kind: 'decision', ...DECISION });
});

test('keeps the decision row and fails naming it when the run names no record directory', (t) => {
  const run = makeRun(t);
  const state = { ...run.state, recordDirectory: undefined };

  assert.deepEqual(applyRecord(state, { kind: 'decide', ...DECISION }, TIME), {
    kind: 'failure',
    detail: "recorded decision row 7 in the run's record alone, not in the person's decision "
      + 'record: the run state names no decision record directory, since the run was started '
      + 'by an older version or while HOME is not set or not an absolute path, or '
      + 'CLAUDE_CONFIG_DIR is set and not an absolute path; the report lists the decision, '
      + 'go on',
  });
  assert.deepEqual(readRows(run).at(-1), { n: 7, time: TIME, kind: 'decision', ...DECISION });
});

test('prints the search of the record directory for the run project, writing nothing', (t) => {
  const run = makeRun(t);
  const directory = String(run.state.recordDirectory);
  const box = {
    kind: 'box',
    project: run.projectRoot,
    session: 's0',
    header: 'Format',
    options: [{ label: 'JSON', description: 'd' }, { label: 'YAML', description: 'd' }],
    multiSelect: false,
    recommended: ['JSON'],
    form: 'took-recommended',
  } as const;

  appendDecisionRow(directory, { ...box, question: 'Which config format?', answer: 'JSON' }, TIME);
  appendDecisionRow(directory, {
    kind: 'correction',
    project: '/work/other',
    session: 's0',
    question: 'Which config format for the tool?',
    choice: 'YAML',
    quote: 'use YAML',
    quoteTime: TIME,
  }, TIME);
  appendDecisionRow(directory, { ...box, question: 'Which test runner?', answer: 'JSON' }, TIME);
  const month = readFileSync(join(directory, '2026-11.jsonl'), 'utf8');

  assert.deepEqual(applyRecord(run.state, { kind: 'search', groups: ['config format'] }, TIME), {
    kind: 'text',
    text: '2026-11:2 correction, other, 2026-11-30: Which config format for the tool? -> YAML '
      + '(quote: "use YAML")\n'
      + '2026-11:1 weak, this project, 2026-11-30: Which config format? -> JSON\n',
  });
  assert.deepEqual(
    [readFileSync(join(directory, '2026-11.jsonl'), 'utf8'), readRows(run).length],
    [month, 6],
  );
});

test('prints that no row matches for a record directory that does not exist yet', (t) => {
  const run = makeRun(t);

  assert.deepEqual(applyRecord(run.state, { kind: 'search', groups: ['config'] }, TIME), {
    kind: 'text',
    text: 'no decision of the record matches\n',
  });
});

test('refuses a search in a run whose state names no record directory', (t) => {
  const run = makeRun(t);
  const state = { ...run.state, recordDirectory: undefined };

  assert.deepEqual(applyRecord(state, { kind: 'search', groups: ['config'] }, TIME), {
    kind: 'failure',
    detail: 'the run state names no decision record directory, since the run was started '
      + 'by an older version or while HOME is not set or not an absolute path, or '
      + 'CLAUDE_CONFIG_DIR is set and not an absolute path; decide without precedents',
  });
});

test('refuses a search when the record directory cannot be read', (t) => {
  const run = makeRun(t);
  const directory = String(run.state.recordDirectory);

  writeFileSync(directory, 'a file where the record directory should be\n');
  const recorded = applyRecord(run.state, { kind: 'search', groups: ['config'] }, TIME);

  assert.ok(recorded.kind === 'failure');
  assert.match(
    recorded.detail,
    new RegExp(`^cannot read the decision record in ${ RegExp.escape(directory) }: .+; decide `
      + 'without precedents$', 'u'),
  );
});

test('appends a revision row with the hash and the text of finish.json', (t) => {
  const run = makeRun(t);
  const text = readFileSync(join(run.state.runDirectory, 'finish.json'), 'utf8');
  const recorded = applyRecord(run.state, { kind: 'revise', reason: 'the start' }, TIME);

  assert.deepEqual(recorded, {
    kind: 'text',
    text: `recorded revision row 7 of finish.json ${ hashText(text) }\n`,
  });
  assert.deepEqual(readRows(run).at(-1), {
    n: 7,
    time: TIME,
    kind: 'revision',
    hash: hashText(text),
    reason: 'the start',
    list: text,
  });
});

test('keeps in each revision row the text of finish.json as that revision wrote it', (t) => {
  const run = makeRun(t);
  const first = readFileSync(join(run.state.runDirectory, 'finish.json'), 'utf8');

  applyRecord(run.state, { kind: 'revise', reason: 'the start' }, TIME);
  writeList(run, [{ id: 'F1', text: 'one', check: QUICK_CHECK }]);
  const second = readFileSync(join(run.state.runDirectory, 'finish.json'), 'utf8');

  applyRecord(run.state, { kind: 'revise', reason: 'one item' }, TIME_AFTER);

  assert.deepEqual(readRows(run).slice(-2), [
    {
      n: 7,
      time: TIME,
      kind: 'revision',
      hash: hashText(first),
      reason: 'the start',
      list: first,
    },
    {
      n: 8,
      time: TIME_AFTER,
      kind: 'revision',
      hash: hashText(second),
      reason: 'one item',
      list: second,
    },
  ]);
});

test('refuses a revision whose list changes the goals of revision 0', (t) => {
  const run = makeRun(t);

  writeGoals(run, [{ id: 'G1', text: 'the help names the new option' }]);
  applyRecord(run.state, { kind: 'revise', reason: 'the start' }, TIME);
  writeGoals(run, [{ id: 'G1', text: 'the help exists' }]);

  assert.deepEqual(applyRecord(run.state, { kind: 'revise', reason: 'r' }, TIME_AFTER), {
    kind: 'failure',
    detail: 'finish.json changes the goals of revision 0 (row 7); put them back as revision 0 '
      + 'has them, since the goals stay as the handover gave them',
  });
  assert.equal(readRows(run).length, 7);
});

test('refuses a revision that changes the first kept goals after an older revision 0', (t) => {
  const run = makeRun(t);

  appendRunRow(run.state.runDirectory, { kind: 'revision', hash: 'h0', reason: 'older' }, TIME);
  writeGoals(run, [{ id: 'G1', text: 'the help names the new option' }]);
  applyRecord(run.state, { kind: 'revise', reason: 'goals added' }, TIME);
  writeGoals(run, [{ id: 'G1', text: 'the help exists' }]);

  assert.deepEqual(applyRecord(run.state, { kind: 'revise', reason: 'r' }, TIME_AFTER), {
    kind: 'failure',
    detail: 'finish.json changes the goals of revision 0 (row 8); put them back as revision 0 '
      + 'has them, since the goals stay as the handover gave them',
  });
});

test('records a revision whose list keeps the goals of revision 0', (t) => {
  const run = makeRun(t);
  const goals = [{ id: 'G1', text: 'the help names the new option' }];
  const fence = { text: 'leave the site alone', paths: ['site/**'] };

  writeGoals(run, goals);
  applyRecord(run.state, { kind: 'revise', reason: 'the start' }, TIME);
  writeFileSync(
    join(run.state.runDirectory, 'finish.json'),
    JSON.stringify({ goals, items: FINISH.items, fences: [fence] }),
  );

  assert.equal(applyRecord(run.state, { kind: 'revise', reason: 'r' }, TIME_AFTER).kind, 'text');
  assert.equal(readRows(run).length, 8);
});

test('prints the launch of R1 at once for a revision that changes an item', (t) => {
  const run = makeRun(t);
  const { runDirectory } = run.state;
  const path = join(runDirectory, 'judge', 'R1.diff');

  writeFileSync(join(runDirectory, 'finish.json'), GOAL_LIST);
  const first = applyRecord(run.state, { kind: 'revise', reason: 'the start' }, TIME);

  writeFileSync(join(runDirectory, 'finish.json'), CHANGED_LIST);
  const second = applyRecord(run.state, { kind: 'revise', reason: 'F1 runs ls' }, TIME_AFTER);

  assert.deepEqual([first, second], [
    { kind: 'text', text: `recorded revision row 7 of finish.json ${ hashText(GOAL_LIST) }\n` },
    {
      kind: 'text',
      text: `recorded revision row 8 of finish.json ${ hashText(CHANGED_LIST) }; it removes or `
        + 'changes F1: launch orchestra:diff-reviewer now, in the background, with the '
        + `description "[standard] judge R1", the diff file ${ path } and the acceptance `
        + `criterion: ${ REVISION_CRITERION }\n`,
    },
  ]);
  assert.match(readFileSync(path, 'utf8'), /^\+ +\{ "id": "F1", .+"ls" \} \}$/mu);
  assert.deepEqual(readRows(run).at(-1), {
    n: 9,
    time: TIME_AFTER,
    kind: 'judge',
    item: 'R1',
    diff: path,
    hash: hashText(CHANGED_LIST),
  });
});

test('names in the launch of a review each removed item and fence', (t) => {
  const run = makeRun(t);
  const fence = { text: 'leave the site alone', paths: ['site/**'] };

  reviseWith(run, { goals: GOALS, items: FINISH.items.slice(0, 2), fences: [fence] }, TIME);

  assert.match(
    readText(reviseWith(run, { goals: GOALS, items: FINISH.items.slice(0, 1), fences: [] }, TIME)),
    /; it removes or changes F2, the fence "leave the site alone": launch /u,
  );
});

test('asks the review a revision missed when writing its diff failed, on the next revise', (t) => {
  const run = makeRun(t);
  const { runDirectory } = run.state;
  const judgeDirectory = join(runDirectory, 'judge');
  const path = join(judgeDirectory, 'R1.diff');

  writeFileSync(join(runDirectory, 'finish.json'), GOAL_LIST);
  applyRecord(run.state, { kind: 'revise', reason: 'the start' }, TIME);
  writeFileSync(join(runDirectory, 'finish.json'), CHANGED_LIST);
  writeFileSync(judgeDirectory, 'not a folder');

  assert.throws(() => applyRecord(run.state, { kind: 'revise', reason: 'F1 runs ls' }, TIME));
  rmSync(judgeDirectory);

  assert.deepEqual(applyRecord(run.state, { kind: 'revise', reason: 'again' }, TIME_AFTER), {
    kind: 'text',
    text: `recorded revision row 9 of finish.json ${ hashText(CHANGED_LIST) }; the review R1 `
      + 'that revision 1 asked was never recorded: launch orchestra:diff-reviewer now, in the '
      + `background, with the description "[standard] judge R1", the diff file ${ path } and `
      + `the acceptance criterion: ${ REVISION_CRITERION }\n`,
  });
  assert.deepEqual(readRows(run).at(-1), {
    n: 10,
    time: TIME_AFTER,
    kind: 'judge',
    item: 'R1',
    diff: path,
    hash: hashText(CHANGED_LIST),
  });
});

test('prints the launch of R1 for a revision that changes only the branch', (t) => {
  const run = makeRun(t);
  const list = { goals: GOALS, items: FINISH.items.slice(0, 1), fences: [] };

  reviseWith(run, { ...list, branch: 'feat/x' }, TIME);

  assert.match(
    readText(reviseWith(run, { ...list, branch: 'scratch' }, TIME_AFTER)),
    /; it removes or changes the branch: launch [^;]+ "\[standard\] judge R1",/u,
  );
});

test('prints the plain line for a revision that only adds an item', (t) => {
  const run = makeRun(t);
  const added = { goals: GOALS, items: FINISH.items.slice(0, 2), fences: [] };

  reviseWith(run, { goals: GOALS, items: FINISH.items.slice(0, 1), fences: [] }, TIME);

  assert.deepEqual(reviseWith(run, added, TIME_AFTER), {
    kind: 'text',
    text: `recorded revision row 8 of finish.json ${ hashText(JSON.stringify(added)) }\n`,
  });
  assert.equal(readRows(run).length, 8);
  assert.equal(existsSync(join(run.state.runDirectory, 'judge')), false);
});

test('prints the plain line for a revision that removes an item of a list with no goal', (t) => {
  const run = makeRun(t);
  const removed = { items: FINISH.items.slice(0, 1), fences: [] };

  reviseWith(run, { items: FINISH.items.slice(0, 2), fences: [] }, TIME);

  assert.deepEqual(reviseWith(run, removed, TIME_AFTER), {
    kind: 'text',
    text: `recorded revision row 8 of finish.json ${ hashText(JSON.stringify(removed)) }\n`,
  });
  assert.equal(readRows(run).length, 8);
});

test('prints the launch of R2 for a revision that only adds after a REWORK of R1', (t) => {
  const run = makeRevisedRun(t);
  const verdict = judgeR1(run);

  appendRunRow(run.state.runDirectory, { ...verdict, verdict: 'REWORK' }, TIME_AFTER);

  assert.match(
    readText(reviseWith(run, FENCED_LIST, TIME_LATEST)),
    /^recorded revision row 11 of finish\.json \w+; it follows a REWORK: launch [^;]+ "\[standard\] judge R2",/u,
  );
  assert.deepEqual(readRows(run).at(-1), {
    n: 12,
    time: TIME_LATEST,
    kind: 'judge',
    item: 'R2',
    diff: join(run.state.runDirectory, 'judge', 'R2.diff'),
    hash: hashText(FENCED_LIST),
  });
});

test('prints the plain line for a revision that only adds after an APPROVE ends a REWORK', (t) => {
  const run = makeRevisedRun(t);
  const verdict = judgeR1(run);

  appendRunRow(run.state.runDirectory, { ...verdict, verdict: 'REWORK' }, TIME_AFTER);
  appendRunRow(run.state.runDirectory, { ...verdict, verdict: 'APPROVE' }, TIME_AFTER);

  assert.deepEqual(reviseWith(run, FENCED_LIST, TIME_LATEST), {
    kind: 'text',
    text: `recorded revision row 12 of finish.json ${ hashText(FENCED_LIST) }\n`,
  });
});

test('asks R3 after a REWORK of R2 that an APPROVE of R1 returned after', (t) => {
  const run = makeRevisedRun(t);
  const { runDirectory } = run.state;
  const second = CHANGED_LIST.replace('"ls"', '"pwd"');
  const hash = hashText(second);
  const verdict = judgeR1(run);

  appendRunRow(runDirectory, { kind: 'revision', hash, reason: 'r', list: second }, TIME_AFTER);
  appendRunRow(runDirectory, { kind: 'judge', item: 'R2', diff: 'R2.diff', hash }, TIME_AFTER);
  appendRunRow(runDirectory, { ...verdict, item: 'R2', hash, verdict: 'REWORK' }, TIME_AFTER);
  appendRunRow(runDirectory, { ...verdict, verdict: 'APPROVE' }, TIME_AFTER);

  assert.match(
    readText(reviseWith(run, FENCED_LIST.replace('"ls"', '"pwd"'), TIME_LATEST)),
    /; it follows a REWORK: launch [^;]+ "\[standard\] judge R3",/u,
  );
});

test('asks R2 for a revision when another revise wrote revision 1 meanwhile', async (t) => {
  const run = makeRun(t);
  const { runDirectory } = run.state;
  const other = CHANGED_LIST.replace('"ls"', '"pwd"');

  writeFileSync(join(runDirectory, 'finish.json'), GOAL_LIST);
  applyRecord(run.state, { kind: 'revise', reason: 'the start' }, TIME);
  writeFileSync(join(runDirectory, 'finish.json'), CHANGED_LIST);
  const recorded = await recordWhileHeld(run, { kind: 'revise', reason: 'F1 runs ls' }, [
    { kind: 'revision', hash: hashText(other), reason: 'F1 runs pwd', list: other },
    { kind: 'judge', item: 'R1', diff: 'judge/R1.diff', hash: hashText(other) },
  ]);

  assert.match(
    recorded !== null && typeof recorded === 'object' && 'text' in recorded
      ? String(recorded.text)
      : '',
    /^recorded revision row 10 of finish\.json \w+; it removes or changes F1: launch [^;]+ "\[standard\] judge R2",/u,
  );
});

test('refuses a revision of a finish.json that is not of its form', (t) => {
  const run = makeRun(t);

  writeFileSync(join(run.state.runDirectory, 'finish.json'), '{"items":[]}');
  const recorded = applyRecord(run.state, { kind: 'revise', reason: 'r' }, TIME);

  assert.equal(recorded.kind, 'failure');
  assert.equal(readRows(run).length, 6);
});

test('refuses a revision of a list whose limits add up to more than 1800 seconds', (t) => {
  const run = makeRun(t);
  const check = { kind: 'command', command: 'true', limitSeconds: 600 };

  writeList(run, [
    { id: 'F1', text: 'one', check },
    { id: 'F2', text: 'two', check },
    { id: 'F3', text: 'three', check },
    { id: 'F4', text: 'four', check },
  ]);

  assert.deepEqual(applyRecord(run.state, { kind: 'revise', reason: 'r' }, TIME), {
    kind: 'failure',
    detail: 'the limitSeconds of the command items add up to 2400; keep the sum at most 1800 '
      + 'seconds',
  });
  assert.equal(readRows(run).length, 6);
});

test('refuses a revision of a list with no item', (t) => {
  const run = makeRun(t);

  writeList(run, []);

  assert.deepEqual(applyRecord(run.state, { kind: 'revise', reason: 'r' }, TIME), {
    kind: 'failure',
    detail: 'finish.json has no item; add the items that say when the work is done',
  });
  assert.equal(readRows(run).length, 6);
});

test('refuses a revision of a list with an id that is not F<n>', (t) => {
  const run = makeRun(t);

  writeList(run, [{ id: 'A1', text: 'one', check: QUICK_CHECK }]);

  assert.deepEqual(applyRecord(run.state, { kind: 'revise', reason: 'r' }, TIME), {
    kind: 'failure',
    detail: 'A1 is not an item id of the form F<n> used once; give each item its own id, F1 to Fn',
  });
  assert.equal(readRows(run).length, 6);
});

test('refuses a revision of a list that uses an id twice', (t) => {
  const run = makeRun(t);

  writeList(run, [
    { id: 'F1', text: 'one', check: QUICK_CHECK },
    { id: 'F1', text: 'two', check: QUICK_CHECK },
  ]);

  assert.deepEqual(applyRecord(run.state, { kind: 'revise', reason: 'r' }, TIME), {
    kind: 'failure',
    detail: 'F1 is not an item id of the form F<n> used once; give each item its own id, F1 to Fn',
  });
  assert.equal(readRows(run).length, 6);
});

test('refuses a revision of a list with a limit outside 1 to 1800 seconds', (t) => {
  const run = makeRun(t);

  writeList(run, [{ id: 'F1', text: 'one', check: { ...QUICK_CHECK, limitSeconds: 1801 } }]);

  assert.deepEqual(applyRecord(run.state, { kind: 'revise', reason: 'r' }, TIME), {
    kind: 'failure',
    detail: 'F1 has limitSeconds 1801; give a command item 1 to 1800 seconds',
  });
  assert.equal(readRows(run).length, 6);
});

test('refuses a revision of a list that leaves out a criterion of the plan', (t) => {
  const run = makePlannedRun(t);
  const recorded = applyRecord(run.state, { kind: 'revise', reason: 'a new plan' }, TIME);

  assert.deepEqual(recorded, {
    kind: 'failure',
    detail: `finish.json leaves out criterion A2 of the plan ${ PLAN }; add an item for it, or `
      + 'remove it with record revise --reason <why> naming A2',
  });
  assert.equal(readRows(run).length, 6);
});

test('records a revision whose reason names the criterion its list leaves out', (t) => {
  const run = makePlannedRun(t);
  const recorded = applyRecord(run.state, { kind: 'revise', reason: 'A2 waits for a host' }, TIME);

  assert.equal(recorded.kind, 'text');
  assert.equal(readRows(run).length, 7);
});

test('records a revision of a list without a criterion that an earlier revision removed', (t) => {
  const run = makePlannedRun(t);

  appendRunRow(run.state.runDirectory, { kind: 'revision', hash: 'h', reason: 'drop A2' }, TIME);
  const recorded = applyRecord(run.state, { kind: 'revise', reason: 'r' }, TIME_AFTER);

  assert.equal(recorded.kind, 'text');
  assert.equal(readRows(run).length, 8);
});

test('writes the diff of a review item and a judge row with its hash', (t) => {
  const run = makeRun(t);
  const { projectRoot, runDirectory, runId } = run.state;
  const path = join(runDirectory, 'judge', 'F2.diff');

  runGit(['update-ref', getRestoreTreeRef(runId), 'HEAD'], projectRoot);
  writeFileSync(join(projectRoot, 'docs', 'guide.md'), 'new\n');
  const recorded = applyRecord(run.state, { kind: 'judge', item: 'F2' }, TIME);
  const diff = readFileSync(path, 'utf8');

  assert.match(diff, /^\+new$/mu);
  assert.deepEqual(recorded, {
    kind: 'text',
    text: 'recorded judge row 7; launch orchestra:diff-reviewer with the description '
      + `"[standard] judge F2", the diff file ${ path } and the acceptance criterion: `
      + 'the guide reads well\n',
  });
  assert.deepEqual(readRows(run).at(-1), {
    n: 7,
    time: TIME,
    kind: 'judge',
    item: 'F2',
    diff: path,
    hash: hashReview('the guide reads well', diff),
  });
});

test('refuses to judge a review item whose diff is empty', (t) => {
  const run = makeRun(t);
  const { projectRoot, runDirectory, runId } = run.state;

  runGit(['update-ref', getRestoreTreeRef(runId), 'HEAD'], projectRoot);

  assert.deepEqual(applyRecord(run.state, { kind: 'judge', item: 'F2' }, TIME), {
    kind: 'failure',
    detail: `the diff of F2 is empty: its paths did not change in ${ projectRoot } since the `
      + 'restore point; the work is likely outside the main checkout, such as on a branch '
      + 'in another worktree; name that branch as "branch" in finish.json, bring the work into '
      + `${ projectRoot }, or revise finish.json`,
  });
  assert.equal(existsSync(join(runDirectory, 'judge', 'F2.diff')), false);
  assert.equal(readRows(run).length, 6);
});

test('writes the diff of a review item changed in the work root of a two-root run', (t) => {
  const run = makeWorktreeRun(t);
  const { runDirectory, runId } = run.state;
  const path = join(runDirectory, 'judge', 'F2.diff');

  runGit(['update-ref', getRestoreTreeRef(runId), 'HEAD'], run.workRoot);
  writeFileSync(join(run.workRoot, 'docs', 'guide.md'), 'new\n');
  const recorded = applyRecord(run.state, { kind: 'judge', item: 'F2' }, TIME);
  const diff = readFileSync(path, 'utf8');

  assert.match(diff, /^\+new$/mu);
  assert.equal(recorded.kind, 'text');
  assert.deepEqual(readRows(run).at(-1), {
    n: 7,
    time: TIME,
    kind: 'judge',
    item: 'F2',
    diff: path,
    hash: hashReview('the guide reads well', diff),
  });
  assert.equal(readFileSync(join(run.projectRoot, 'docs', 'guide.md'), 'utf8'), 'old\n');
});

test('refuses to judge an empty diff naming the work root of a two-root run', (t) => {
  const run = makeWorktreeRun(t);
  const { workRoot } = run;

  runGit(['update-ref', getRestoreTreeRef(run.state.runId), 'HEAD'], workRoot);
  writeFileSync(join(run.projectRoot, 'docs', 'guide.md'), 'new\n');

  assert.deepEqual(applyRecord(run.state, { kind: 'judge', item: 'F2' }, TIME), {
    kind: 'failure',
    detail: `the diff of F2 is empty: its paths did not change in ${ workRoot } since the `
      + 'restore point; the work is likely outside that work tree, such as on a branch '
      + 'in another worktree; name that branch as "branch" in finish.json, bring the work into '
      + `${ workRoot }, or revise finish.json`,
  });
  assert.equal(readRows(run).length, 6);
});

test('writes the diff of a named branch of another worktree, uncommitted work in', (t) => {
  const run = makeNamingRun(t, LANDING);
  const path = join(run.state.runDirectory, 'judge', 'F2.diff');

  writeLandingWork(run.landingRoot);
  const recorded = applyRecord(run.state, { kind: 'judge', item: 'F2' }, TIME);
  const diff = readFileSync(path, 'utf8');

  assert.match(diff, /^\+committed$/mu);
  assert.match(diff, /^\+uncommitted$/mu);
  assert.equal(recorded.kind, 'text');
  assert.deepEqual(readRows(run).at(-1), {
    n: 7,
    time: TIME,
    kind: 'judge',
    item: 'F2',
    diff: path,
    hash: hashReview('the guide reads well', diff),
  });
});

test('writes the diff at the tip of a named branch whose locked worktree folder is gone', (t) => {
  const run = makeNamingRun(t, LANDING);

  writeLandingWork(run.landingRoot);
  runGit(['worktree', 'lock', run.landingRoot], run.projectRoot);
  rmSync(run.landingRoot, { recursive: true });
  const recorded = applyRecord(run.state, { kind: 'judge', item: 'F2' }, TIME);
  const diff = readFileSync(join(run.state.runDirectory, 'judge', 'F2.diff'), 'utf8');

  assert.equal(recorded.kind, 'text');
  assert.match(diff, /^\+committed$/mu);
  assert.doesNotMatch(diff, /uncommitted/u);
});

test('refuses to judge on a named branch the repository does not hold', (t) => {
  const run = makeNamingRun(t, 'feat/absent');

  writeLandingWork(run.landingRoot);

  assert.deepEqual(applyRecord(run.state, { kind: 'judge', item: 'F2' }, TIME), {
    kind: 'failure',
    detail: 'finish.json names the branch feat/absent, which the repository does not hold; open '
      + 'it, or name the branch the work lands on as "branch", and revise finish.json',
  });
  assert.equal(existsSync(join(run.state.runDirectory, 'judge', 'F2.diff')), false);
  assert.equal(readRows(run).length, 6);
});

test('refuses to judge an empty diff naming the branch and its worktree', (t) => {
  const run = makeNamingRun(t, LANDING);

  assert.deepEqual(applyRecord(run.state, { kind: 'judge', item: 'F2' }, TIME), {
    kind: 'failure',
    detail: `the diff of F2 is empty: its paths did not change on ${ LANDING } in `
      + `${ run.landingRoot } since the handover; name the branch the work lands on as "branch" `
      + 'in finish.json or revise finish.json',
  });
  assert.equal(readRows(run).length, 6);
});

test('refuses to judge an empty diff at the tip of a branch checked out nowhere', (t) => {
  const run = makeNamingRun(t, LANDING);

  runGit(['worktree', 'remove', '--force', run.landingRoot], run.projectRoot);

  assert.deepEqual(applyRecord(run.state, { kind: 'judge', item: 'F2' }, TIME), {
    kind: 'failure',
    detail: `the diff of F2 is empty: its paths did not change on ${ LANDING } at its tip since `
      + 'the handover; name the branch the work lands on as "branch" in finish.json or revise '
      + 'finish.json',
  });
  assert.equal(readRows(run).length, 6);
});

test('sends a master plan\'s sub-plan work to a command check when its diff is empty', (t) => {
  const run = makeNamingRun(t, LANDING);
  const state = { ...run.state, plan: PLAN, planSource: 'master' } as const;
  const directory = join(run.projectRoot, '.yapus', 'plans', PLAN);

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'plan.md'), MASTER_PLAN);
  writeLandingWork(run.landingRoot);

  assert.deepEqual(applyRecord(state, { kind: 'judge', item: 'F2' }, TIME), {
    kind: 'failure',
    detail: `the diff of F2 is empty: its paths did not change in ${ run.projectRoot } since the `
      + 'restore point, and with a master plan a review reads no other work tree; check the work '
      + 'of a sub-plan with a command run in its worktree, and revise finish.json',
  });
  assert.equal(readRows(run).length, 6);
});

for (const [item, detail] of [
  ['F1', 'F1 is not a review item of finish.json'],
  ['F9', 'F9 is not a review item of finish.json'],
  ['F3', 'F3 names no paths to judge; revise finish.json'],
] as const) {
  test(`refuses to judge ${ item }`, (t) => {
    const run = makeRun(t);

    assert.deepEqual(applyRecord(run.state, { kind: 'judge', item }, TIME), {
      kind: 'failure',
      detail,
    });
    assert.equal(readRows(run).length, 6);
  });
}

test('writes R0 as the whole list in added lines and a judge row with its text', (t) => {
  const run = makeRun(t);
  const path = join(run.state.runDirectory, 'judge', 'R0.diff');

  writeFileSync(join(run.state.runDirectory, 'finish.json'), GOAL_LIST);
  const recorded = applyRecord(run.state, { kind: 'judge', item: 'R0' }, TIME);

  assert.equal(
    readFileSync(path, 'utf8'),
    '--- /dev/null\n+++ b/finish.json\n@@ -0,0 +1,7 @@\n+{\n'
      + '+  "goals": [{ "id": "G1", "text": "the help names the option" }],\n'
      + '+  "items": [\n'
      + '+    { "id": "F1", "text": "t", "check": { "kind": "command", "command": "true" } }\n'
      + '+  ],\n'
      + '+  "fences": []\n+}\n',
  );
  assert.deepEqual(recorded, {
    kind: 'text',
    text: 'recorded judge row 7; launch orchestra:diff-reviewer with the description '
      + `"[standard] judge R0", the diff file ${ path } and the acceptance criterion: `
      + `${ START_CRITERION }\n`,
  });
  assert.deepEqual(readRows(run).at(-1), {
    n: 7,
    time: TIME,
    kind: 'judge',
    item: 'R0',
    diff: path,
    hash: hashText(GOAL_LIST),
    list: GOAL_LIST,
  });
});

test('judges as R0 the text revision 0 keeps once revision 0 exists', (t) => {
  const run = makeRun(t);
  const { runDirectory } = run.state;

  writeFileSync(join(runDirectory, 'finish.json'), GOAL_LIST);
  applyRecord(run.state, { kind: 'revise', reason: 'the start' }, TIME);
  writeFileSync(join(runDirectory, 'finish.json'), CHANGED_LIST);
  applyRecord(run.state, { kind: 'judge', item: 'R0' }, TIME_AFTER);

  assert.deepEqual(readRows(run).at(-1), {
    n: 8,
    time: TIME_AFTER,
    kind: 'judge',
    item: 'R0',
    diff: join(runDirectory, 'judge', 'R0.diff'),
    hash: hashText(GOAL_LIST),
    list: GOAL_LIST,
  });
});

test('judges as R0 the first kept list with goals after a revision 0 that keeps none', (t) => {
  const run = makeRun(t);
  const { runDirectory } = run.state;

  appendRunRow(runDirectory, { kind: 'revision', hash: 'h0', reason: 'an older version' }, TIME);
  writeFileSync(join(runDirectory, 'finish.json'), GOAL_LIST);
  applyRecord(run.state, { kind: 'revise', reason: 'goals added' }, TIME);
  writeFileSync(join(runDirectory, 'finish.json'), CHANGED_LIST);
  applyRecord(run.state, { kind: 'judge', item: 'R0' }, TIME_AFTER);

  assert.deepEqual(readRows(run).at(-1), {
    n: 9,
    time: TIME_AFTER,
    kind: 'judge',
    item: 'R0',
    diff: join(runDirectory, 'judge', 'R0.diff'),
    hash: hashText(GOAL_LIST),
    list: GOAL_LIST,
  });
});

test('refuses R0 and revision 0 for a list whose goals share an id, writing no row', (t) => {
  const run = makeRun(t);
  const reason = '"G1" is not a goal id of the form G<n> used once; give each goal its own id, '
    + 'G1 to Gn';

  writeGoals(run, [{ id: 'G1', text: 'one' }, { id: 'G1', text: 'two' }]);

  assert.deepEqual(
    [
      applyRecord(run.state, { kind: 'judge', item: 'R0' }, TIME),
      applyRecord(run.state, { kind: 'revise', reason: 'the start' }, TIME),
    ],
    [{ kind: 'failure', detail: reason }, { kind: 'failure', detail: reason }],
  );
  assert.equal(readRows(run).length, 6);
});

test('judges as R0 a base whose goals an older version froze out of their form', (t) => {
  const run = makeRun(t);
  const { runDirectory } = run.state;
  const list = GOAL_LIST.replace('"G1"', '"G01"');

  appendRunRow(runDirectory, { kind: 'revision', hash: hashText(list), reason: 'r', list }, TIME);
  writeFileSync(join(runDirectory, 'finish.json'), list);

  assert.equal(applyRecord(run.state, { kind: 'judge', item: 'R0' }, TIME_AFTER).kind, 'text');
  assert.deepEqual(readRows(run).at(-1), {
    n: 8,
    time: TIME_AFTER,
    kind: 'judge',
    item: 'R0',
    diff: join(runDirectory, 'judge', 'R0.diff'),
    hash: hashText(list),
    list,
  });
});

test('refuses R0 for a list that names no goal and writes no row or diff', (t) => {
  const run = makeRun(t);

  assert.deepEqual(applyRecord(run.state, { kind: 'judge', item: 'R0' }, TIME), {
    kind: 'failure',
    detail: 'finish.json names no goal; write the goals of the handover into "goals" first',
  });
  assert.equal(readRows(run).length, 6);
  assert.equal(existsSync(join(run.state.runDirectory, 'judge')), false);
});

test('writes R1 as the diff from revision 0 to revision 1 with revision 1\'s hash', (t) => {
  const run = makeRevisedRun(t);
  const path = join(run.state.runDirectory, 'judge', 'R1.diff');
  const recorded = applyRecord(run.state, { kind: 'judge', item: 'R1' }, TIME_LATEST);

  assert.equal(
    readFileSync(path, 'utf8'),
    '--- a/finish.json\n+++ b/finish.json\n@@ -1,7 +1,7 @@\n {\n'
      + '   "goals": [{ "id": "G1", "text": "the help names the option" }],\n'
      + '   "items": [\n'
      + '-    { "id": "F1", "text": "t", "check": { "kind": "command", "command": "true" } }\n'
      + '+    { "id": "F1", "text": "t", "check": { "kind": "command", "command": "ls" } }\n'
      + '   ],\n'
      + '   "fences": []\n }\n',
  );
  assert.deepEqual(recorded, {
    kind: 'text',
    text: 'recorded judge row 9; launch orchestra:diff-reviewer with the description '
      + `"[standard] judge R1", the diff file ${ path } and the acceptance criterion: `
      + `${ REVISION_CRITERION }\n`,
  });
  assert.deepEqual(readRows(run).at(-1), {
    n: 9,
    time: TIME_LATEST,
    kind: 'judge',
    item: 'R1',
    diff: path,
    hash: hashText(CHANGED_LIST),
  });
});

test('refuses to judge a revision record revise has not recorded', (t) => {
  const run = makeRevisedRun(t);

  assert.deepEqual(applyRecord(run.state, { kind: 'judge', item: 'R2' }, TIME_LATEST), {
    kind: 'failure',
    detail: 'record.jsonl holds no revision 2 of finish.json; judge R2 once record revise has '
      + 'recorded it',
  });
  assert.equal(readRows(run).length, 8);
});

test('refuses to judge a revision whose previous revision keeps no text', (t) => {
  const run = makeRun(t);
  const { runDirectory } = run.state;

  appendRunRow(runDirectory, { kind: 'revision', hash: 'h', reason: 'the start' }, TIME);
  appendRunRow(
    runDirectory,
    { kind: 'revision', hash: hashText(GOAL_LIST), reason: 'r', list: GOAL_LIST },
    TIME_AFTER,
  );
  writeFileSync(join(runDirectory, 'finish.json'), GOAL_LIST);

  assert.deepEqual(applyRecord(run.state, { kind: 'judge', item: 'R1' }, TIME_LATEST), {
    kind: 'failure',
    detail: 'revision 1 of finish.json or the revision before it keeps no text of the list, '
      + 'since an older version recorded it, so R1 has nothing to compare; judge a later '
      + 'revision',
  });
  assert.equal(readRows(run).length, 8);
});

for (const [item, row] of [['F4', 1], ['F5', 2]] as const) {
  test(`holds ${ item } on guard row ${ String(row) } of its own check`, (t) => {
    const run = makeRun(t);
    const recorded = applyRecord(run.state, { kind: 'hold', item, row }, TIME);

    assert.deepEqual(recorded, {
      kind: 'text',
      text: `recorded hold row 7: ${ item } on row ${ String(row) }\n`,
    });
    assert.deepEqual(readRows(run).at(-1), { n: 7, time: TIME, kind: 'hold', item, row });
  });
}

const REFUSED_HOLDS = [
  ['F1', 9, "row 9 does not exist; hold an item only on a guard's skip or refuse row"],
  ['F1', 3, 'row 3 is a refusal whose reason names a retry; retry the step as it says'],
  ['F1', 4, 'row 4 is a refusal whose reason names a retry; retry the step as it says'],
  ['F1', 5, 'row 5 is a refusal whose reason names a retry; retry the step as it says'],
  ['F1', 6, 'row 6 is a question row; hold an item only on a skip or refuse row'],
  ['F9', 1, 'F9 is not an item of finish.json'],
  [
    'F1',
    1,
    'row 1 records another command than the check of F1; revise finish.json so that step is the '
      + 'check of F1, run the finish check, then hold it on a row of its check',
  ],
  [
    'F2',
    1,
    'F2 is a review item, which is never held; revise finish.json so the step it cannot pass '
      + 'without is its check, run the finish check, then hold it',
  ],
] as const;

test('refuses to hold an item on a row of its check when its last check ran', (t) => {
  const run = makeRun(t);
  const skip = {
    n: 7, time: TIME, kind: 'skip', guard: 'others', command: 'npm test', reason: 'r',
  };

  appendFileSync(join(run.state.runDirectory, 'record.jsonl'), `${ JSON.stringify(skip) }\n`);

  assert.deepEqual(applyRecord(run.state, { kind: 'hold', item: 'F1', row: 7 }, TIME), {
    kind: 'failure',
    detail: 'the guard lets the check of F1 run, and an item is held only while the guard keeps '
      + 'its check from running; repair what makes F1 fail',
  });
  assert.equal(readRows(run).length, 7);
});

test('refuses a hold before the finish check gave the item an outcome', (t) => {
  const run = makeRun(t);

  rmSync(join(run.state.runDirectory, 'finish-results.json'));

  assert.deepEqual(applyRecord(run.state, { kind: 'hold', item: 'F4', row: 1 }, TIME), {
    kind: 'failure',
    detail: 'F4 has no outcome of its current check yet; run the finish check first, then hold '
      + 'it',
  });
  assert.equal(readRows(run).length, 6);
});

test('refuses a hold whose outcome came before the last revision of finish.json', (t) => {
  const run = makeRun(t);
  const revision = {
    n: 7, time: '2026-11-30T12:00:01.000Z', kind: 'revision', hash: 'h', reason: 'r',
  };

  appendFileSync(join(run.state.runDirectory, 'record.jsonl'), `${ JSON.stringify(revision) }\n`);

  assert.deepEqual(applyRecord(run.state, { kind: 'hold', item: 'F4', row: 1 }, TIME), {
    kind: 'failure',
    detail: 'F4 has no outcome of its current check yet; run the finish check first, then hold '
      + 'it',
  });
});

test('judges a hold by a finish check that read a revision newer than its start', async (t) => {
  const run = makeAfkRun(t);
  const { runDirectory } = run.state;
  const text = `${ JSON.stringify({ items: [FINISH.items[3]], fences: [] }, undefined, 2) }\n`;
  const rows = [
    { n: 1, time: TIME, ...GUARD_ROWS[0] },
    { n: 2, time: TIME_AFTER, kind: 'revision', hash: hashText(text), reason: 'r' },
  ];

  writeFileSync(join(runDirectory, 'finish.json'), text);
  writeFileSync(
    join(runDirectory, 'record.jsonl'),
    `${ rows.map((row) => JSON.stringify(row)).join('\n') }\n`,
  );
  await checkFinish(run.state, { dataDir: run.dataDir, time: TIME });

  assert.deepEqual(applyRecord(run.state, { kind: 'hold', item: 'F4', row: 1 }, TIME_AFTER), {
    kind: 'text',
    text: 'recorded hold row 3: F4 on row 1\n',
  });
});

test('refuses a hold after a revision the last check did not read', async (t) => {
  const run = makeAfkRun(t);
  const { runDirectory } = run.state;
  const text = `${ JSON.stringify({ items: [FINISH.items[3]], fences: [] }, undefined, 2) }\n`;
  const revision = { kind: 'revision', hash: hashText(text), reason: 'r' } as const;
  // The check reads the skip row, timed after the revision it does not read.
  const rows = [
    { n: 1, time: TIME_LATEST, ...GUARD_ROWS[0] },
    { n: 2, time: TIME, ...revision },
  ];

  writeFileSync(join(runDirectory, 'finish.json'), text);
  writeFileSync(
    join(runDirectory, 'record.jsonl'),
    `${ rows.map((row) => JSON.stringify(row)).join('\n') }\n`,
  );
  await checkFinish(run.state, { dataDir: run.dataDir, time: TIME });
  appendRunRow(runDirectory, revision, TIME_AFTER);

  assert.deepEqual(applyRecord(run.state, { kind: 'hold', item: 'F4', row: 1 }, TIME_LATEST), {
    kind: 'failure',
    detail: 'F4 has no outcome of its current check yet; run the finish check first, then hold '
      + 'it',
  });
});

test('judges by time a hold on results that carry no lastRow', (t) => {
  const run = makeRun(t);
  const revision = { n: 7, time: TIME_BEFORE, kind: 'revision', hash: 'h', reason: 'r' };

  appendFileSync(join(run.state.runDirectory, 'record.jsonl'), `${ JSON.stringify(revision) }\n`);

  assert.deepEqual(applyRecord(run.state, { kind: 'hold', item: 'F4', row: 1 }, TIME), {
    kind: 'text',
    text: 'recorded hold row 8: F4 on row 1\n',
  });
});

test('holds an item whose last outcome is asked on a guard row of its check', (t) => {
  const run = makeRun(t);

  writeResults(run, { id: 'F4', outcome: 'asked', tail: 'skipped' });

  assert.deepEqual(applyRecord(run.state, { kind: 'hold', item: 'F4', row: 1 }, TIME), {
    kind: 'text',
    text: 'recorded hold row 7: F4 on row 1\n',
  });
});

test('holds an asked item whose check the guard kept from running', (t) => {
  const run = makeRun(t);

  writeResults(run, { id: 'F4', outcome: 'asked', askedFrom: 'guarded', tail: 'skipped' });

  assert.deepEqual(applyRecord(run.state, { kind: 'hold', item: 'F4', row: 1 }, TIME), {
    kind: 'text',
    text: 'recorded hold row 7: F4 on row 1\n',
  });
});

test('refuses a hold on an asked item whose check ran and failed', (t) => {
  const run = makeRun(t);
  const skip = {
    n: 7, time: TIME, kind: 'skip', guard: 'others', command: 'npm test', reason: 'r',
  };

  appendFileSync(join(run.state.runDirectory, 'record.jsonl'), `${ JSON.stringify(skip) }\n`);
  writeResults(run, { id: 'F1', outcome: 'asked', askedFrom: 'fail', exitCode: 1 });

  assert.deepEqual(applyRecord(run.state, { kind: 'hold', item: 'F1', row: 7 }, TIME), {
    kind: 'failure',
    detail: 'the guard lets the check of F1 run, and an item is held only while the guard keeps '
      + 'its check from running; repair what makes F1 fail',
  });
  assert.equal(readRows(run).length, 7);
});

for (const [item, row, detail] of REFUSED_HOLDS) {
  test(`refuses to hold ${ item } on row ${ String(row) }`, (t) => {
    const run = makeRun(t);

    assert.deepEqual(applyRecord(run.state, { kind: 'hold', item, row }, TIME), {
      kind: 'failure',
      detail,
    });
    assert.equal(readRows(run).length, 6);
  });
}

test('writes one ask row for two items', (t) => {
  const run = makeRun(t);
  const recorded = applyRecord(run.state, { kind: 'ask', ...ASK, source: 'plan' }, TIME);

  assert.deepEqual(recorded, {
    kind: 'text',
    text: 'recorded ask row 7 on F1, F2; while every item that does not pass is asked or held, '
      + 'your stop passes and the run waits: end your turn with a message that names each '
      + 'question\n',
  });
  assert.deepEqual(readRows(run).at(-1), {
    n: 7, time: TIME, kind: 'ask', ...ASK, source: 'plan',
  });
});

test('writes an ask row with no source for the run\'s own finding', (t) => {
  const run = makeRun(t);

  applyRecord(run.state, { kind: 'ask', ...ASK, items: ['F4'] }, TIME);

  assert.deepEqual(readRows(run).at(-1), {
    n: 7, time: TIME, kind: 'ask', ...ASK, items: ['F4'],
  });
});

test('writes an ask on an item a live ask already holds', (t) => {
  const run = makeRun(t);

  applyRecord(run.state, { kind: 'ask', ...ASK }, TIME);
  const recorded = applyRecord(run.state, { kind: 'ask', ...ASK, items: ['F1'] }, TIME);

  assert.equal(recorded.kind, 'text');
  assert.deepEqual(readRows(run).at(-1), {
    n: 8, time: TIME, kind: 'ask', ...ASK, items: ['F1'],
  });
});

test('writes an ask on an item whose last outcome is asked', (t) => {
  const run = makeRun(t);

  writeResults(run, { id: 'F1', outcome: 'asked', exitCode: 1 });

  assert.deepEqual(applyRecord(run.state, { kind: 'ask', ...ASK, items: ['F1'] }, TIME), {
    kind: 'text',
    text: 'recorded ask row 7 on F1; while every item that does not pass is asked or held, your '
      + 'stop passes and the run waits: end your turn with a message that names each question\n',
  });
});

test('refuses an ask naming each item finish.json lacks, that passes or is held', (t) => {
  const run = makeRun(t);
  const results = {
    ...RESULTS,
    items: [{ id: 'F1', outcome: 'pass', exitCode: 0 }, ...RESULTS.items.slice(1)],
  };

  writeFileSync(join(run.state.runDirectory, 'finish-results.json'), JSON.stringify(results));
  const request = { kind: 'ask', ...ASK, items: ['F9', 'F1', 'F4', 'F5', 'F7'] } as const;

  assert.deepEqual(applyRecord(run.state, request, TIME), {
    kind: 'failure',
    detail: 'items not in finish.json: F9, F7; ask on items of finish.json; items that pass or '
      + 'are held: F1, F5; ask only on items that neither pass nor are held',
  });
  assert.equal(readRows(run).length, 6);
});

test('refuses an ask before the finish check gave its items an outcome', (t) => {
  const run = makeRun(t);

  rmSync(join(run.state.runDirectory, 'finish-results.json'));

  assert.deepEqual(applyRecord(run.state, { kind: 'ask', ...ASK }, TIME), {
    kind: 'failure',
    detail: 'items with no outcome of their current check yet: F1, F2; run the finish check '
      + 'first, then ask',
  });
  assert.equal(readRows(run).length, 6);
});

test('refuses an ask whose outcomes came before the last revision of finish.json', (t) => {
  const run = makeRun(t);
  const revision = {
    n: 7, time: '2026-11-30T12:00:01.000Z', kind: 'revision', hash: 'h', reason: 'r',
  };

  appendFileSync(join(run.state.runDirectory, 'record.jsonl'), `${ JSON.stringify(revision) }\n`);

  assert.deepEqual(applyRecord(run.state, { kind: 'ask', ...ASK }, TIME), {
    kind: 'failure',
    detail: 'items with no outcome of their current check yet: F1, F2; run the finish check '
      + 'first, then ask',
  });
  assert.equal(readRows(run).length, 7);
});

test('refuses an ask when finish.json is not of its form', (t) => {
  const run = makeRun(t);

  writeFileSync(join(run.state.runDirectory, 'finish.json'), '{"items":[]}');

  assert.equal(applyRecord(run.state, { kind: 'ask', ...ASK }, TIME).kind, 'failure');
  assert.equal(readRows(run).length, 6);
});

test('writes a start limit row with the week lines the runner printed', (t) => {
  const run = makeRun(t);
  const recorded = recordLimit(run.state, () => ({
    error: undefined,
    status: 0,
    signal: undefined,
    stdout: `${ WEEK_LINES.join('\n') }\nCurrent session: 4% used\n`,
  }), TIME);

  assert.deepEqual(recorded, {
    kind: 'text',
    text: `recorded limit row 7: ${ WEEK_LINES.join('; ') }\n`,
  });
  assert.deepEqual(readRows(run).at(-1), {
    n: 7, time: TIME, kind: 'limit', phase: 'start', lines: WEEK_LINES,
  });
});

test('writes a start limit row with the cause when the runner throws', (t) => {
  const run = makeRun(t);
  const recorded = recordLimit(run.state, () => {
    throw new Error('spawn failed');
  }, TIME);
  const cause = 'claude -p /usage could not start: spawn failed';

  assert.deepEqual(recorded, {
    kind: 'text',
    text: `recorded limit row 7: not read, ${ cause }\n`,
  });
  assert.deepEqual(readRows(run).at(-1), {
    n: 7, time: TIME, kind: 'limit', phase: 'start', cause,
  });
});

test('writes a start limit row without running claude on a billed login', (t) => {
  const run = makeRun(t);
  const state = { ...run.state, billing: { authMethod: 'api-key', apiProvider: 'firstParty' } };
  const recorded = recordLimit(state, () => assert.fail('it ran'), TIME);
  const cause = 'the run\'s login is not a claude.ai subscription';

  assert.deepEqual(recorded, {
    kind: 'text',
    text: `recorded limit row 7: not read, ${ cause }\n`,
  });
  assert.deepEqual(readRows(run).at(-1), {
    n: 7, time: TIME, kind: 'limit', phase: 'start', cause,
  });
});

test('writes a first direction row without --previous', (t) => {
  const run = makeRun(t);

  assert.deepEqual(applyRecord(run.state, { kind: 'direction', ...DIRECTION }, TIME), {
    kind: 'text',
    text: 'recorded direction row 7\n',
  });
  assert.deepEqual(readRows(run).at(-1), { n: 7, time: TIME, kind: 'direction', ...DIRECTION });
});

test('refuses a second direction row without --previous, naming the last one\'s next', (t) => {
  const run = makeRun(t);

  applyRecord(run.state, { kind: 'direction', ...DIRECTION }, TIME);

  assert.deepEqual(applyRecord(run.state, { kind: 'direction', ...DIRECTION }, TIME_AFTER), {
    kind: 'failure',
    detail: 'name with --previous whether the change your last direction row promised '
      + 'happened: start S3',
  });
  assert.equal(readRows(run).length, 7);
});

test('writes a second direction row with --previous', (t) => {
  const run = makeRun(t);
  const second = { ...DIRECTION, next: 'land S3', previous: 'S3 started' };

  applyRecord(run.state, { kind: 'direction', ...DIRECTION }, TIME);

  assert.deepEqual(applyRecord(run.state, { kind: 'direction', ...second }, TIME_AFTER), {
    kind: 'text',
    text: 'recorded direction row 8\n',
  });
  assert.deepEqual(readRows(run).at(-1), {
    n: 8, time: TIME_AFTER, kind: 'direction', ...second,
  });
});

test('refuses a direction row without --previous once another writer wrote one', async (t) => {
  const run = makeRun(t);
  const other = { kind: 'direction', ...DIRECTION } as const;

  assert.deepEqual(await recordWhileHeld(run, { kind: 'direction', ...DIRECTION }, [other]), {
    kind: 'failure',
    detail: 'name with --previous whether the change your last direction row promised '
      + 'happened: start S3',
  });
  assert.equal(readRows(run).length, 7);
});

// Runs the record request in another process while this one holds the
// record's lock; once that process has started the call, appends the rows as
// another writer holding the lock would, numbered after the record's rows at
// TIME, then frees the lock. Returns what the call recorded.
async function recordWhileHeld(
  run: AfkRun,
  request: Readonly<Record<string, unknown>>,
  rows: readonly Readonly<Record<string, unknown>>[],
): Promise<unknown> {
  const { runDirectory } = run.state;
  const lock = join(runDirectory, 'record.jsonl.lock');
  const started = join(runDirectory, 'started');
  const first = readRows(run).length + 1;
  const script = "import { writeFileSync } from 'node:fs';\n"
    + `import { applyRecord } from ${ JSON.stringify(MODULE) };\n`
    + `writeFileSync(${ JSON.stringify(started) }, '');\n`
    + `const recorded = applyRecord(${ JSON.stringify(run.state) }, `
    + `${ JSON.stringify(request) }, '${ TIME_AFTER }');\n`
    + 'process.stdout.write(JSON.stringify(recorded));\n';

  writeFileSync(lock, '');
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script]);
  const chunks: Buffer[] = [];

  child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
  const closed = new Promise((resolve) => {
    child.on('close', resolve);
  });

  await waitHolding(lock, started);
  await sleep(HOLD_MS);
  appendFileSync(
    join(runDirectory, 'record.jsonl'),
    rows.map((row, index) => `${ JSON.stringify({ n: first + index, time: TIME, ...row }) }\n`)
      .join(''),
  );
  rmSync(lock);
  await closed;

  const recorded: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));

  return recorded;
}

// Waits until the file exists, keeping the lock fresh meanwhile, so that no
// writer takes it over as stale.
async function waitHolding(lock: string, path: string): Promise<void> {
  while (!existsSync(path)) {
    const now = Date.now() / 1000;

    utimesSync(lock, now, now);
    await sleep(POLL_MS);
  }
}

// Writes a last finish check that gave the one item its outcome.
function writeResults(run: AfkRun, result: Readonly<Record<string, unknown>>): void {
  writeFileSync(
    join(run.state.runDirectory, 'finish-results.json'),
    JSON.stringify({ ...RESULTS, items: [result] }),
  );
}

// A run whose finish.json holds FINISH, whose record holds GUARD_ROWS as rows
// 1 to 6 and whose last finish check gave RESULTS, in a repository whose
// first commit holds docs/guide.md.
function makeRun(t: TestContext): AfkRun {
  const run = makeAfkRun(t, { files: [{ path: 'docs/guide.md', text: 'old\n' }] });
  const { runDirectory } = run.state;
  const rows = GUARD_ROWS.map((row, n) => JSON.stringify({ n: n + 1, time: TIME, ...row }));

  writeFileSync(join(runDirectory, 'finish.json'), `${ JSON.stringify(FINISH, undefined, 2) }\n`);
  writeFileSync(join(runDirectory, 'record.jsonl'), `${ rows.join('\n') }\n`);
  writeFileSync(join(runDirectory, 'finish-results.json'), `${ JSON.stringify(RESULTS) }\n`);

  return run;
}

// The run of makeRun bound to a plan whose criteria are A1 and A2, with a
// finish list that covers A1 alone.
function makePlannedRun(t: TestContext): AfkRun {
  const run = makeRun(t);
  const directory = join(run.projectRoot, '.yapus', 'plans', PLAN);

  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'plan.md'),
    '# Plan: work\n\n## Acceptance\n\n- A1. the tests pass\n- A2. the guide reads well\n',
  );
  writeList(run, [{ id: 'F1', text: 'the tests pass', criterion: 'A1', check: QUICK_CHECK }]);

  return { ...run, state: { ...run.state, plan: PLAN, planSource: 'prompt-log' } };
}

// The run of makeRun whose record holds GOAL_LIST as revision 0, row 7, and
// CHANGED_LIST as revision 1, row 8, which its finish.json holds.
function makeRevisedRun(t: TestContext): AfkRun {
  const run = makeRun(t);
  const { runDirectory } = run.state;

  appendRunRow(
    runDirectory,
    { kind: 'revision', hash: hashText(GOAL_LIST), reason: 'the start', list: GOAL_LIST },
    TIME,
  );
  appendRunRow(
    runDirectory,
    { kind: 'revision', hash: hashText(CHANGED_LIST), reason: 'F1 runs ls', list: CHANGED_LIST },
    TIME_AFTER,
  );
  writeFileSync(join(runDirectory, 'finish.json'), CHANGED_LIST);

  return run;
}

// Appends the judge row of R1 on revision 1 of the run of makeRevisedRun,
// and returns a verdict row on it without its verdict.
function judgeR1(run: AfkRun): { kind: 'verdict'; item: string; hash: string; agentId: string } {
  const hash = hashText(CHANGED_LIST);

  appendRunRow(run.state.runDirectory, { kind: 'judge', item: 'R1', diff: 'R1.diff', hash }, TIME);

  return { kind: 'verdict', item: 'R1', hash, agentId: 'a1' };
}

// Writes the list, or its JSON when it is not a text, as the run's
// finish.json and records it with record revise.
function reviseWith(run: AfkRun, list: object | string, time: string): Recorded {
  const text = typeof list === 'string' ? list : JSON.stringify(list);

  writeFileSync(join(run.state.runDirectory, 'finish.json'), text);

  return applyRecord(run.state, { kind: 'revise', reason: 'r' }, time);
}

// The text a record call printed, or its failure's detail.
function readText(recorded: Recorded): string {
  return recorded.kind === 'text' ? recorded.text : recorded.detail;
}

// Writes the items as the run's finish.json, with no fence.
function writeList(run: AfkRun, items: readonly unknown[]): void {
  writeFileSync(
    join(run.state.runDirectory, 'finish.json'),
    JSON.stringify({ items, fences: [] }),
  );
}

// Writes FINISH with the goals as the run's finish.json.
function writeGoals(run: AfkRun, goals: readonly unknown[]): void {
  writeFileSync(join(run.state.runDirectory, 'finish.json'), JSON.stringify({ goals, ...FINISH }));
}

// The run of makeRun with its work root a linked worktree on a branch of its
// own, its run directory in the repository.
function makeWorktreeRun(t: TestContext): AfkRun {
  const run = makeAfkRun(t, {
    files: [{ path: 'docs/guide.md', text: 'old\n' }],
    worktreeBranch: 'work',
  });
  const { runDirectory } = run.state;
  const rows = GUARD_ROWS.map((row, n) => JSON.stringify({ n: n + 1, time: TIME, ...row }));

  writeFileSync(join(runDirectory, 'finish.json'), `${ JSON.stringify(FINISH, undefined, 2) }\n`);
  writeFileSync(join(runDirectory, 'record.jsonl'), `${ rows.join('\n') }\n`);
  writeFileSync(join(runDirectory, 'finish-results.json'), `${ JSON.stringify(RESULTS) }\n`);

  return run;
}

// A run of makeLandingRun, its worktree on LANDING, whose finish.json holds
// FINISH naming the branch and whose record holds GUARD_ROWS as rows 1 to 6.
function makeNamingRun(t: TestContext, branch: string): LandingRun {
  const run = makeLandingRun(t, LANDING);
  const { runDirectory } = run.state;
  const finish = { ...FINISH, branch };
  const rows = GUARD_ROWS.map((row, n) => JSON.stringify({ n: n + 1, time: TIME, ...row }));

  writeFileSync(join(runDirectory, 'finish.json'), `${ JSON.stringify(finish, undefined, 2) }\n`);
  writeFileSync(join(runDirectory, 'record.jsonl'), `${ rows.join('\n') }\n`);

  return run;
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

// Rows 2026-11:1 to 2026-11:5 of the person's decision record: a box answer
// and a correction the search shows, an unconfirmed model row, a box answer
// the correction replaced and a confirmation, which it never shows.
function writePrecedents(directory: string, project: string): void {
  const base = { project, session: 's0' } as const;
  const box = {
    ...base,
    kind: 'box',
    header: 'Format',
    options: [{ label: 'JSON', description: 'd' }, { label: 'YAML', description: 'd' }],
    multiSelect: false,
    recommended: ['JSON'],
    question: 'Which config format?',
    answer: 'JSON',
    form: 'took-recommended',
  } as const;
  const quoted = { quote: 'use YAML', quoteTime: TIME } as const;

  appendDecisionRow(directory, box, TIME);
  appendDecisionRow(directory, {
    ...base, kind: 'model', run: 'r0', runRow: 1, subject: 's', choice: 'c', reason: 'r',
    source: 'recommendation',
  }, TIME);
  appendDecisionRow(directory, box, TIME);
  appendDecisionRow(directory, {
    ...base, ...quoted, kind: 'correction', choice: 'YAML', corrects: '2026-11:3',
  }, TIME);
  appendDecisionRow(directory, {
    ...base, ...quoted, kind: 'confirmation', confirms: '2026-11:9',
  }, TIME);
}

function readRows(run: AfkRun): readonly unknown[] {
  return readFileSync(join(run.state.runDirectory, 'record.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line): unknown => JSON.parse(line));
}
