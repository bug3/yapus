import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { applyRecord } from '../../../../../../hooks/claude/delegator/afk/record/apply-record.ts';
import {
  getRestoreTreeRef,
} from '../../../../../../hooks/claude/delegator/afk/record/get-judge-diff.ts';
import { hashText } from '../../../../../../hooks/claude/delegator/afk/record/hash-text.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { type AfkRun, makeAfkRun } from '../helpers/make-afk-run.ts';

const TIME = '2026-11-30T12:00:00.000Z';
const FINISH = {
  items: [
    { id: 'F1', text: 'the tests pass', check: { kind: 'command', command: 'npm test' } },
    { id: 'F2', text: 'the guide reads well', check: { kind: 'review', paths: ['docs/**'] } },
    { id: 'F3', text: 'nothing to read', check: { kind: 'review', paths: [] } },
  ],
  fences: [],
};
const GUARD_ROWS = [
  { kind: 'skip', guard: 'others', command: 'git push', reason: 'leaves the machine' },
  { kind: 'refuse', guard: 'no-backup', cause: 'size', command: 'rm -rf big', reason: 'r' },
  { kind: 'refuse', guard: 'no-backup', cause: 'critical-path', command: 'rm -rf ~', reason: 'r' },
  { kind: 'refuse', guard: 'no-backup', cause: 'not-literal', command: 'rm "$X"', reason: 'r' },
  { kind: 'refuse', guard: 'no-backup', cause: 'extract-target', command: 'tar -x', reason: 'r' },
  { kind: 'question', text: 'Which format?', options: ['JSON', 'YAML'] },
];
const DECISION = {
  source: 'recommendation',
  subject: 'the config format',
  choice: 'JSON',
  reason: 'the project reads JSON already',
  wayBack: 'revert the commit',
  publicInterface: false,
} as const;

test('appends a decision row of I4 and names its number', (t) => {
  const run = makeRun(t);
  const recorded = applyRecord(run.state, { kind: 'decide', ...DECISION, question: 6 }, TIME);

  assert.deepEqual(recorded, { kind: 'text', text: 'recorded decision row 7\n' });
  assert.deepEqual(readRows(run).at(-1), {
    n: 7,
    time: TIME,
    kind: 'decision',
    ...DECISION,
    question: 6,
  });
});

test('refuses a decision whose question row is not a question', (t) => {
  const run = makeRun(t);

  assert.deepEqual(applyRecord(run.state, { kind: 'decide', ...DECISION, question: 1 }, TIME), {
    kind: 'failure',
    detail: "row 1 is not a question row; name the question's row",
  });
  assert.equal(readRows(run).length, 6);
});

test('appends a revision row with the hash of finish.json', (t) => {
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
  });
});

test('refuses a revision of a finish.json that is not of its form', (t) => {
  const run = makeRun(t);

  writeFileSync(join(run.state.runDirectory, 'finish.json'), '{"items":[]}');
  const recorded = applyRecord(run.state, { kind: 'revise', reason: 'r' }, TIME);

  assert.equal(recorded.kind, 'failure');
  assert.equal(readRows(run).length, 6);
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
    text: 'recorded judge row 7; launch delegator:diff-reviewer with the description '
      + `"[standard] judge F2", the diff file ${ path } and the acceptance criterion: `
      + 'the guide reads well\n',
  });
  assert.deepEqual(readRows(run).at(-1), {
    n: 7,
    time: TIME,
    kind: 'judge',
    item: 'F2',
    diff: path,
    hash: hashText(diff),
  });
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

for (const row of [1, 2]) {
  test(`holds an item on guard row ${ String(row) }`, (t) => {
    const run = makeRun(t);
    const recorded = applyRecord(run.state, { kind: 'hold', item: 'F1', row }, TIME);

    assert.deepEqual(recorded, {
      kind: 'text',
      text: `recorded hold row 7: F1 on row ${ String(row) }\n`,
    });
    assert.deepEqual(readRows(run).at(-1), { n: 7, time: TIME, kind: 'hold', item: 'F1', row });
  });
}

const REFUSED_HOLDS = [
  ['F1', 9, "row 9 does not exist; hold an item only on a guard's skip or refuse row"],
  ['F1', 3, 'row 3 is a refusal whose reason names a retry; retry the step as it says'],
  ['F1', 4, 'row 4 is a refusal whose reason names a retry; retry the step as it says'],
  ['F1', 5, 'row 5 is a refusal whose reason names a retry; retry the step as it says'],
  ['F1', 6, 'row 6 is a question row; hold an item only on a skip or refuse row'],
  ['F9', 1, 'F9 is not an item of finish.json'],
] as const;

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

// A run whose finish.json holds FINISH and whose record holds GUARD_ROWS as
// rows 1 to 6, in a repository whose first commit holds docs/guide.md.
function makeRun(t: TestContext): AfkRun {
  const run = makeAfkRun(t, { files: [{ path: 'docs/guide.md', text: 'old\n' }] });
  const { runDirectory } = run.state;
  const rows = GUARD_ROWS.map((row, n) => JSON.stringify({ n: n + 1, time: TIME, ...row }));

  writeFileSync(join(runDirectory, 'finish.json'), `${ JSON.stringify(FINISH, undefined, 2) }\n`);
  writeFileSync(join(runDirectory, 'record.jsonl'), `${ rows.join('\n') }\n`);

  return run;
}

function readRows(run: AfkRun): readonly unknown[] {
  return readFileSync(join(run.state.runDirectory, 'record.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line): unknown => JSON.parse(line));
}
