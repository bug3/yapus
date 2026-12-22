import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  readPlanRows,
  toPlanId,
} from '../../../../../hooks/claude/shared/plans/read-plan-rows.ts';

test('reads the rows of a Sub-plans table with their waits and files', () => {
  const plan = [
    '# work',
    '',
    '## Sub-plans',
    '',
    '| Id | Name | Waits for | Branch | Files |',
    '|---|---|---|---|---|',
    '| SP1 | afk | none | `feat/x-afk` | `hooks/a.ts`, `tests/a.test.ts` |',
    '| SP2 | run | SP1 (both change `hooks/a.ts`) | `feat/x-run` | `hooks/a.ts` |',
    '',
    '## Status',
    '',
    '- SP1: done with `abc1234`.',
  ].join('\n');

  assert.deepEqual(readPlanRows(plan), {
    kind: 'master',
    rows: [
      {
        id: 'SP1',
        label: 'SP1',
        waitsFor: [],
        files: ['hooks/a.ts', 'tests/a.test.ts'],
        filesCell: '`hooks/a.ts`, `tests/a.test.ts`',
        state: 'done',
      },
      {
        id: 'SP2',
        label: 'SP2',
        waitsFor: ['SP1'],
        files: ['hooks/a.ts'],
        filesCell: '`hooks/a.ts`',
        state: 'open',
      },
    ],
  });
});

test('reads the rows of the first Slices table with their needs', () => {
  const plan = [
    '## Slices',
    '',
    '| Id | Intent | Files (with their tests) | Needs | Oracle |',
    '|---|---|---|---|---|',
    '| S1 | one | `a.ts` | none | `npm test` |',
    '| S2 | two | `b.ts` | S1 (`a.ts`); S1 again | `npm test` |',
    '',
    '| Id | Files | Needs |',
    '|---|---|---|',
    '| S9 | `c.ts` | none |',
    '',
    '## Status',
    '',
    '| Id | State |',
    '|---|---|',
    '| S1 | done |',
  ].join('\n');

  assert.deepEqual(readPlanRows(plan), {
    kind: 'slices',
    rows: [
      { id: 'S1', label: 'S1', waitsFor: [], files: ['a.ts'], filesCell: '`a.ts`', state: 'done' },
      {
        id: 'S2',
        label: 'S2',
        waitsFor: ['S1'],
        files: ['b.ts'],
        filesCell: '`b.ts`',
        state: 'open',
      },
    ],
  });
});

test('reads the state of a row from list and table forms of Status', () => {
  const plan = [
    '## Slices',
    '',
    '| Id | Files | Needs |',
    '|---|---|---|',
    '| S1 | `a.ts` | none |',
    '| S2 | `b.ts` | none |',
    '| S3 | `c.ts` | none |',
    '| S4 | `d.ts` | none |',
    '| S5 | `e.ts` | none |',
    '',
    '## Status',
    '',
    'S4 is done, a sentence and no list item.',
    '- S1 blocked: it waits until S2 is done.',
    '* **S2**: Done with `abc1234`.',
    '1. S3 waits for nothing.',
    '| S5 | open, then done |',
    '| S1 | done |',
  ].join('\n');

  assert.deepEqual(readPlanRows(plan), {
    kind: 'slices',
    rows: [
      {
        id: 'S1',
        label: 'S1',
        waitsFor: [],
        files: ['a.ts'],
        filesCell: '`a.ts`',
        state: 'blocked',
      },
      { id: 'S2', label: 'S2', waitsFor: [], files: ['b.ts'], filesCell: '`b.ts`', state: 'done' },
      {
        id: 'S3',
        label: 'S3',
        waitsFor: [],
        files: ['c.ts'],
        filesCell: '`c.ts`',
        state: 'unknown',
      },
      { id: 'S4', label: 'S4', waitsFor: [], files: ['d.ts'], filesCell: '`d.ts`', state: 'open' },
      { id: 'S5', label: 'S5', waitsFor: [], files: ['e.ts'], filesCell: '`e.ts`', state: 'open' },
    ],
  });
});

test('reads no state word that stands before the row id in its Status line', () => {
  const plan = [
    '## Slices',
    '',
    '| Id | Files | Needs |',
    '|---|---|---|',
    '| S1 | `a.ts` | none |',
    '| S2 | `b.ts` | none |',
    '',
    '## Status',
    '',
    '- Done: S1, S2',
  ].join('\n');

  assert.deepEqual(readPlanRows(plan), {
    kind: 'slices',
    rows: [
      {
        id: 'S1',
        label: 'S1',
        waitsFor: [],
        files: ['a.ts'],
        filesCell: '`a.ts`',
        state: 'unknown',
      },
      { id: 'S2', label: 'S2', waitsFor: [], files: ['b.ts'], filesCell: '`b.ts`', state: 'open' },
    ],
  });
});

test('matches padded and unpadded ids across the table, the needs and Status', () => {
  const plan = [
    '## Slices',
    '',
    '| Id | Files | Needs |',
    '|---|---|---|',
    '| S01 | `a.ts` | none |',
    '| S10 | `b.ts` | S1, S001 |',
    '',
    '## Status',
    '',
    '- S1: done',
    '- S010: blocked on a question',
  ].join('\n');

  assert.deepEqual(readPlanRows(plan), {
    kind: 'slices',
    rows: [
      {
        id: 'S1',
        label: 'S01',
        waitsFor: [],
        files: ['a.ts'],
        filesCell: '`a.ts`',
        state: 'done',
      },
      {
        id: 'S10',
        label: 'S10',
        waitsFor: ['S1'],
        files: ['b.ts'],
        filesCell: '`b.ts`',
        state: 'blocked',
      },
    ],
  });
});

test('gives unknown files for a cell with no code span and cuts a glob at its first star', () => {
  const plan = [
    '## Slices',
    '',
    '| Id | Files | Needs |',
    '|---|---|---|',
    '| S1 | the docs | none |',
    '| S2 | `hooks/codex/**`, `plugins/*/plugin.json` | none |',
  ].join('\n');

  assert.deepEqual(readPlanRows(plan), {
    kind: 'slices',
    rows: [
      {
        id: 'S1',
        label: 'S1',
        waitsFor: [],
        files: undefined,
        filesCell: 'the docs',
        state: 'open',
      },
      {
        id: 'S2',
        label: 'S2',
        waitsFor: [],
        files: ['hooks/codex/', 'plugins/'],
        filesCell: '`hooks/codex/**`, `plugins/*/plugin.json`',
        state: 'open',
      },
    ],
  });
});

test('reads the paths of a files cell written as plain text separated by commas', () => {
  const plan = [
    '## Slices',
    '',
    '| Id | Files | Needs |',
    '|---|---|---|',
    '| S1 | a.ts, tests/a.test.ts | none |',
    '| S2 | hooks/codex/** | none |',
    '| S3 | the docs, a.ts | none |',
    '| S4 | none | none |',
  ].join('\n');

  assert.deepEqual(readPlanRows(plan), {
    kind: 'slices',
    rows: [
      {
        id: 'S1',
        label: 'S1',
        waitsFor: [],
        files: ['a.ts', 'tests/a.test.ts'],
        filesCell: 'a.ts, tests/a.test.ts',
        state: 'open',
      },
      {
        id: 'S2',
        label: 'S2',
        waitsFor: [],
        files: ['hooks/codex/'],
        filesCell: 'hooks/codex/**',
        state: 'open',
      },
      {
        id: 'S3',
        label: 'S3',
        waitsFor: [],
        files: undefined,
        filesCell: 'the docs, a.ts',
        state: 'open',
      },
      { id: 'S4', label: 'S4', waitsFor: [], files: undefined, filesCell: 'none', state: 'open' },
    ],
  });
});

test('reads no rows from a plan with no Slices or Sub-plans table', () => {
  assert.deepEqual(
    [
      readPlanRows('# work\n\n## Goal\n\n| Id | Files |\n|---|---|\n| S1 | `a.ts` |\n'),
      readPlanRows('# work\n\n## Slices\n\nNone yet.\n\n## Status\n\n- S1: open\n'),
      readPlanRows('## Sub-plans\n\nNone yet.\n\n## Slices\n\n| Id | Files |\n|---|---|\n'
        + '| S1 | `a.ts` |\n'),
      readPlanRows('## Slices\n\n```\n| Id | Files |\n|---|---|\n| S1 | `a.ts` |\n```\n'),
    ],
    [{ kind: 'none' }, { kind: 'none' }, { kind: 'none' }, { kind: 'none' }],
  );
});

test('reads a Status table\'s state column alone', () => {
  const plan = [
    '## Slices',
    '',
    '| Id | Files | Needs |',
    '|---|---|---|',
    '| S1 | `a.ts` | none |',
    '| S2 | `b.ts` | S1 |',
    '| S3 | `c.ts` | none |',
    '| S4 | `d.ts` | none |',
    '',
    '## Status',
    '',
    '| Id | Branch | State |',
    '|---|---|---|',
    '| S1 | feat/done-count | blocked |',
    '| S2 | feat/b | done: abc1234 |',
    '| S3 | feat/c | merged into S2, not done |',
    '',
    '- S4: done',
  ].join('\n');

  assert.deepEqual(readPlanRows(plan), {
    kind: 'slices',
    rows: [
      {
        id: 'S1',
        label: 'S1',
        waitsFor: [],
        files: ['a.ts'],
        filesCell: '`a.ts`',
        state: 'blocked',
      },
      {
        id: 'S2',
        label: 'S2',
        waitsFor: ['S1'],
        files: ['b.ts'],
        filesCell: '`b.ts`',
        state: 'done',
      },
      {
        id: 'S3',
        label: 'S3',
        waitsFor: [],
        files: ['c.ts'],
        filesCell: '`c.ts`',
        state: 'unknown',
      },
      { id: 'S4', label: 'S4', waitsFor: [], files: ['d.ts'], filesCell: '`d.ts`', state: 'open' },
    ],
  });
});

test('reads a list item\'s state from the word after the row id alone', () => {
  const plan = [
    '## Slices',
    '',
    '| Id | Files | Needs |',
    '|---|---|---|',
    '| S1 | `a.ts` | none |',
    '| S2 | `b.ts` | none |',
    '| S3 | `c.ts` | none |',
    '',
    '## Status',
    '',
    '- S1 is not done',
    '- S2: not done yet, blocked by review',
    '- S3 - **done** with `abc1234`',
  ].join('\n');

  assert.deepEqual(readPlanRows(plan), {
    kind: 'slices',
    rows: [
      {
        id: 'S1',
        label: 'S1',
        waitsFor: [],
        files: ['a.ts'],
        filesCell: '`a.ts`',
        state: 'unknown',
      },
      {
        id: 'S2',
        label: 'S2',
        waitsFor: [],
        files: ['b.ts'],
        filesCell: '`b.ts`',
        state: 'unknown',
      },
      { id: 'S3', label: 'S3', waitsFor: [], files: ['c.ts'], filesCell: '`c.ts`', state: 'done' },
    ],
  });
});

test('reads list items when Status opens with them, not with a table', () => {
  const plan = [
    '## Slices',
    '',
    '| Id | Files | Needs |',
    '|---|---|---|',
    '| S1 | `a.ts` | none |',
    '| S2 | `b.ts` | none |',
    '',
    '## Status',
    '',
    '- S1: done',
    '',
    '| Id | State |',
    '|---|---|',
    '| S2 | blocked |',
  ].join('\n');

  assert.deepEqual(readPlanRows(plan), {
    kind: 'slices',
    rows: [
      { id: 'S1', label: 'S1', waitsFor: [], files: ['a.ts'], filesCell: '`a.ts`', state: 'done' },
      {
        id: 'S2',
        label: 'S2',
        waitsFor: [],
        files: ['b.ts'],
        filesCell: '`b.ts`',
        state: 'blocked',
      },
    ],
  });
});

test('reads the first Status table alone, not a later one', () => {
  const plan = [
    '## Slices',
    '',
    '| Id | Files | Needs |',
    '|---|---|---|',
    '| S1 | `a.ts` | none |',
    '| S2 | `b.ts` | none |',
    '',
    '## Status',
    '',
    '| Id | State |',
    '|---|---|',
    '| S1 | open |',
    '',
    'Merged commits:',
    '',
    '| Id | Commit |',
    '|---|---|',
    '| S2 | done |',
  ].join('\n');

  assert.deepEqual(readPlanRows(plan), {
    kind: 'slices',
    rows: [
      { id: 'S1', label: 'S1', waitsFor: [], files: ['a.ts'], filesCell: '`a.ts`', state: 'open' },
      { id: 'S2', label: 'S2', waitsFor: [], files: ['b.ts'], filesCell: '`b.ts`', state: 'open' },
    ],
  });
});

test('reads a row with a missing cell and two rows of one id as unknown', () => {
  const plan = [
    '## Slices',
    '',
    '| Id | Files | Needs |',
    '|---|---|---|',
    '| S1 | `a.ts` | none |',
    '| S2 | `b.ts` | none |',
    '| S02 | `c.ts` | none |',
    '| S3 | `d.ts` |',
    '',
    '## Status',
    '',
    '- S1: done',
    '- S2: done',
    '- S3: open',
  ].join('\n');

  assert.deepEqual(readPlanRows(plan), {
    kind: 'slices',
    rows: [
      { id: 'S1', label: 'S1', waitsFor: [], files: ['a.ts'], filesCell: '`a.ts`', state: 'done' },
      {
        id: 'S2',
        label: 'S2',
        waitsFor: [],
        files: ['b.ts'],
        filesCell: '`b.ts`',
        state: 'unknown',
      },
      {
        id: 'S2',
        label: 'S02',
        waitsFor: [],
        files: ['c.ts'],
        filesCell: '`c.ts`',
        state: 'unknown',
      },
      {
        id: 'S3',
        label: 'S3',
        waitsFor: [],
        files: ['d.ts'],
        filesCell: '`d.ts`',
        state: 'unknown',
      },
    ],
  });
});

test('reads no rows from a table with no column for what a row waits for', () => {
  assert.deepEqual(
    [
      readPlanRows('## Slices\n\n| Id | Files | Depends on |\n|---|---|---|\n'
        + '| S1 | `a.ts` | none |\n'),
      readPlanRows('## Sub-plans\n\n| Id | Files | After |\n|---|---|---|\n'
        + '| SP1 | `a/` | none |\n'),
    ],
    [{ kind: 'none' }, { kind: 'none' }],
  );
});

test('reads the Status of a plan of 4000 rows once, within a second', () => {
  const ids = [...Array(4000).keys()].map((index) => `S${ String(index + 1) }`);
  const plan = [
    '## Slices',
    '',
    '| Id | Files | Needs |',
    '|---|---|---|',
    ...ids.map((id) => `| ${ id } | \`${ id }.ts\` | none |`),
    '',
    '## Status',
    '',
    '| Id | State |',
    '|---|---|',
    ...ids.map((id) => `| ${ id } | done |`),
  ].join('\n');
  const start = performance.now();
  const read = readPlanRows(plan);

  assert.ok(performance.now() - start < 1000);
  assert.ok(read.kind === 'slices' && read.rows.every(({ state }) => state === 'done'));
});

test('reads an id written as S or SP and a number without its padding', () => {
  assert.deepEqual(
    [toPlanId('S03'), toPlanId('SP02'), toPlanId(' S10 '), toPlanId('S0'), toPlanId('SP1')],
    ['S3', 'SP2', 'S10', 'S0', 'SP1'],
  );
});

test('reads no id from other text', () => {
  assert.deepEqual(
    [
      toPlanId('F3'),
      toPlanId('s3'),
      toPlanId('S3,'),
      toPlanId('judge'),
      toPlanId('S'),
      toPlanId('SP'),
    ],
    [undefined, undefined, undefined, undefined, undefined, undefined],
  );
});
