import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  readFinishList,
} from '../../../../../../hooks/claude/shared/afk/record/read-finish-list.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const LIST = {
  items: [
    {
      id: 'F1',
      text: 'the tests pass',
      criterion: 'A1',
      check: { kind: 'command', command: 'npm test', limitSeconds: 300 },
    },
    { id: 'F2', text: 'the docs read well', check: { kind: 'review', paths: ['docs/**'] } },
  ],
  fences: [{ text: 'leave the site alone', paths: ['site/**'] }],
};

test('reads the finish list with its text', (t) => {
  const runDirectory = makeTempDir(t);
  const text = JSON.stringify(LIST);

  writeFileSync(join(runDirectory, 'finish.json'), text);

  assert.deepEqual(readFinishList(runDirectory), { kind: 'list', list: LIST, text });
});

test('reads the goals the finish list names beside its items', (t) => {
  const runDirectory = makeTempDir(t);
  const goals = [{ id: 'G1', text: 'the help names the new option' }];
  const text = JSON.stringify({ goals, ...LIST });

  writeFileSync(join(runDirectory, 'finish.json'), text);

  assert.deepEqual(readFinishList(runDirectory), {
    kind: 'list',
    list: { goals, ...LIST },
    text,
  });
});

test('gives a command check without a limit the default of 600 seconds', (t) => {
  const runDirectory = makeTempDir(t);
  const item = { id: 'F1', text: 'x', check: { kind: 'command', command: 'true' } };

  writeFileSync(join(runDirectory, 'finish.json'), JSON.stringify({ items: [item], fences: [] }));
  const read = readFinishList(runDirectory);

  assert.deepEqual(read.kind === 'list' ? read.list.items[0]?.check : read, {
    kind: 'command',
    command: 'true',
    limitSeconds: 600,
  });
});

test('names a missing finish.json', (t) => {
  const runDirectory = makeTempDir(t);
  const path = join(runDirectory, 'finish.json');

  assert.deepEqual(readFinishList(runDirectory), {
    kind: 'failure',
    reason: `${ path } does not exist; write the finish list first`,
  });
});

const MALFORMED: readonly unknown[] = [
  'not json',
  [],
  { items: [] },
  { items: [{ id: 'F1', text: 'x' }], fences: [] },
  { items: [{ id: 'F1', text: 'x', check: { kind: 'shell', command: 'x' } }], fences: [] },
  { items: [{ id: 'F1', text: 'x', check: { kind: 'review', paths: 'a' } }], fences: [] },
  { items: [{ id: 1, text: 'x', check: { kind: 'review', paths: [] } }], fences: [] },
  {
    items: [{ id: 'F1', text: 'x', criterion: 3, check: { kind: 'review', paths: [] } }],
    fences: [],
  },
  { items: [], fences: [{ text: 'x' }] },
];

for (const value of MALFORMED) {
  test(`names a finish.json that holds ${ JSON.stringify(value) }`, (t) => {
    const runDirectory = makeTempDir(t);

    writeFileSync(
      join(runDirectory, 'finish.json'),
      typeof value === 'string' ? value : JSON.stringify(value),
    );

    assert.equal(readFinishList(runDirectory).kind, 'failure');
  });
}

test('reads a check of the run\'s time and drops any other way to pass it names', (t) => {
  const runDirectory = makeTempDir(t);
  const item = { id: 'F1', text: 'the time left goes to defects' };
  const check = { kind: 'time-used', command: 'true', limitSeconds: 9 };

  writeFileSync(
    join(runDirectory, 'finish.json'),
    JSON.stringify({ items: [{ ...item, check }], fences: [] }),
  );
  const read = readFinishList(runDirectory);

  assert.ok(read.kind === 'list');
  assert.deepEqual(read.list.items, [{ ...item, check: { kind: 'time-used' } }]);
});

test('reads the branch the finish list names', (t) => {
  const runDirectory = makeTempDir(t);
  const text = JSON.stringify({ branch: 'feat/x', ...LIST });

  writeFileSync(join(runDirectory, 'finish.json'), text);

  assert.deepEqual(readFinishList(runDirectory), {
    kind: 'list',
    list: { branch: 'feat/x', ...LIST },
    text,
  });
});

test('names a finish.json whose branch is a number', (t) => {
  assertBranchRefused(makeTempDir(t), 3);
});

test('names a finish.json whose branch is empty', (t) => {
  assertBranchRefused(makeTempDir(t), '');
});

test('names a finish.json whose branch is null', (t) => {
  assertBranchRefused(makeTempDir(t), JSON.parse('null'));
});

test('names a finish.json whose goals are not a list', (t) => {
  assertGoalsRefused(makeTempDir(t), 'G1');
});

test('names a finish.json whose goal has no text', (t) => {
  assertGoalsRefused(makeTempDir(t), [{ id: 'G1', words: 'the help names the new option' }]);
});

test('names a finish.json whose goal id is a number', (t) => {
  assertGoalsRefused(makeTempDir(t), [{ id: 1, text: 'the help names the new option' }]);
});

// Asserts that a finish list of LIST's form holding the goals, written to the
// run directory, fails with the reason goals that are not a list of goals
// give.
function assertGoalsRefused(runDirectory: string, goals: unknown): void {
  const path = join(runDirectory, 'finish.json');

  writeFileSync(path, JSON.stringify({ goals, ...LIST }));

  assert.deepEqual(readFinishList(runDirectory), {
    kind: 'failure',
    reason: `${ path } holds "goals" that are not [{"id","text"}]; write there each goal of the`
      + ' handover in the person\'s own words, its id G1 to Gn',
  });
}

// Asserts that a finish list of LIST's form holding the branch, written to
// the run directory, fails with the reason a branch that is not a non-empty
// string gives.
function assertBranchRefused(runDirectory: string, branch: unknown): void {
  const path = join(runDirectory, 'finish.json');

  writeFileSync(path, JSON.stringify({ ...LIST, branch }));

  assert.deepEqual(readFinishList(runDirectory), {
    kind: 'failure',
    reason: `${ path } holds a "branch" that is not a non-empty string; write there the short`
      + ' name of the branch the run\'s commits land on, or leave it out',
  });
}
