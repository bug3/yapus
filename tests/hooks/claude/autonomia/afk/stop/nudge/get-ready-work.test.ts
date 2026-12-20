import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlanRow } from '../../../../../../../hooks/claude/autonomia/plans/read-plan-rows.ts';
import {
  getReadyWork,
  type ReadyWork,
} from '../../../../../../../hooks/claude/autonomia/afk/stop/nudge/get-ready-work.ts';
import type {
  SessionLaunch,
} from '../../../../../../../hooks/claude/autonomia/afk/state/read-session-launches.ts';

const TIME = '2026-12-20T10:00:00Z';

test('reads an open row with known files whose waits are done as ready', () => {
  const rows = [
    getRow('S1', { state: 'done', files: ['a.ts'] }),
    getRow('S2', { waitsFor: ['S1'], files: ['b.ts'] }),
    getRow('S3', { files: ['c.ts'] }),
  ];

  assert.deepEqual(getIds(getReadyWork(rows, [getLaunch(['S3'])])), {
    done: ['S1'],
    ready: ['S2'],
  });
});

test('reads no row as started or ready when no launch names a plan id', () => {
  const rows = [getRow('S1', { files: ['a.ts'] })];

  assert.deepEqual(getReadyWork(rows, []), { kind: 'untold' });
  assert.deepEqual(
    getReadyWork(rows, [getLaunch([]), getLaunch(['F1', 'R2'])]),
    { kind: 'untold' },
  );
});

test('reads a row a launch names, padded or nested, as started', () => {
  const rows = [
    getRow('S3', { files: ['a.ts'] }, 'S03'),
    getRow('S4', { files: ['b.ts'] }),
    getRow('S5', { files: ['c.ts'] }),
  ];
  const launches = [getLaunch(['S03']), { ...getLaunch(['S4']), isNested: true }];

  assert.deepEqual(getIds(getReadyWork(rows, launches)), { done: [], ready: ['S5'] });
});

test('reads a blocked row and a row that waits for an open row as not ready', () => {
  const rows = [
    getRow('S1', { state: 'blocked', files: ['a.ts'] }),
    getRow('S2', { files: ['b.ts'] }),
    getRow('S3', { waitsFor: ['S2'], files: ['c.ts'] }),
    getRow('S4', { files: ['d.ts'] }),
  ];

  assert.deepEqual(getIds(getReadyWork(rows, [getLaunch(['S2'])])), { done: [], ready: ['S4'] });
});

test('reads a row of unknown state as neither done nor ready', () => {
  const rows = [
    getRow('S1', { state: 'unknown', files: ['a.ts'] }),
    getRow('S2', { waitsFor: ['S1'], files: ['b.ts'] }),
    getRow('S3', { files: ['c.ts'] }),
  ];

  assert.deepEqual(getIds(getReadyWork(rows, [getLaunch(['S9'])])), { done: [], ready: ['S3'] });
});

test('reads a row that waits for an id missing from the table as not ready', () => {
  const rows = [getRow('S2', { waitsFor: ['S9'], files: ['b.ts'] })];

  assert.deepEqual(getIds(getReadyWork(rows, [getLaunch(['S1'])])), { done: [], ready: [] });
});

test('reads a row with unknown files as not ready', () => {
  const rows = [getRow('S1', { files: undefined }), getRow('S2', { files: ['b.ts'] })];

  assert.deepEqual(getIds(getReadyWork(rows, [getLaunch(['S9'])])), { done: [], ready: ['S2'] });
});

test('reads a row that shares a file or a prefix with a started row as not ready', () => {
  const rows = [
    getRow('S1', { files: ['afk/stop/'] }),
    getRow('S2', { files: ['afk/stop/main.ts'] }),
    getRow('S3', { files: ['afk/stop/nudge/get-nudge.ts', 'docs/a.md'] }),
    getRow('S4', { files: ['docs/'] }),
    getRow('S5', { files: ['afk/record/apply-record.ts'] }),
  ];

  assert.deepEqual(
    getIds(getReadyWork(rows, [getLaunch(['S1']), getLaunch(['S4'])])),
    { done: [], ready: ['S5'] },
  );
});

test('reads of the rows that share a file the first in the plan\'s order as ready', () => {
  const rows = [
    getRow('S1', { files: ['x.ts'] }),
    getRow('S2', { files: ['a.ts'] }),
    getRow('S3', { files: ['a.ts', 'c.ts'] }),
    getRow('S4', { files: ['b.ts'] }),
    getRow('S5', { files: ['b'] }),
    getRow('S6', { files: ['c.ts'] }),
  ];

  assert.deepEqual(
    getIds(getReadyWork(rows, [getLaunch(['S1'])])),
    { done: [], ready: ['S2', 'S4', 'S6'] },
  );
});

test('compares files in one normal form', () => {
  const rows = [
    getRow('S1', { files: ['x.ts', 'src/'] }),
    getRow('S2', { files: ['./x.ts'] }),
    getRow('S3', { files: ['src//a.ts'] }),
    getRow('S4', { files: ['./docs/../src/b.ts'] }),
    getRow('S5', { files: ['./y.ts'] }),
  ];

  assert.deepEqual(getIds(getReadyWork(rows, [getLaunch(['S1'])])), { done: [], ready: ['S5'] });
});

test('lets a started row that is done share files with a ready row', () => {
  const rows = [
    getRow('S1', { state: 'done', files: ['a.ts'] }),
    getRow('S2', { files: ['a.ts'] }),
  ];

  assert.deepEqual(getIds(getReadyWork(rows, [getLaunch(['S1'])])), {
    done: ['S1'],
    ready: ['S2'],
  });
});

test('reads no row as ready while a started row that is not done has unknown files', () => {
  const rows = [getRow('S1', { files: undefined }), getRow('S2', { files: ['b.ts'] })];

  assert.deepEqual(getIds(getReadyWork(rows, [getLaunch(['S1'])])), { done: [], ready: [] });
});

test('reads Sub-plans rows by their SP ids alone', () => {
  const rows = [getRow('SP2', { files: ['a/'] }), getRow('SP3', { files: ['b/'] })];

  assert.deepEqual(
    getIds(getReadyWork(rows, [getLaunch(['SP2', 'S3'])])),
    { done: [], ready: ['SP3'] },
  );
});

// A plan row of the id, open with no waits and no files unless the fields say
// otherwise, written as the label or the id.
function getRow(id: string, fields: Partial<PlanRow>, label = id): PlanRow {
  return { id, label, waitsFor: [], files: undefined, state: 'open', ...fields };
}

function getLaunch(tags: readonly string[]): SessionLaunch {
  return { time: TIME, agentType: 'orchestra:finisher', tags, isNested: false };
}

// The ids of the done and the ready rows of read work.
function getIds(work: ReadyWork): { done: string[]; ready: string[] } {
  assert.ok(work.kind === 'read');

  return { done: work.done.map(({ id }) => id), ready: work.ready.map(({ id }) => id) };
}
