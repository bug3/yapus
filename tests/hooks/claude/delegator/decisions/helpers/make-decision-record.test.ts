import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import {
  readDecisionRows,
} from '../../../../../../hooks/claude/delegator/decisions/store/read-decision-rows.ts';
import { makeDecisionRecord } from './make-decision-record.ts';

const NOVEMBER = '2026-11-30T12:00:00.000Z';
const DECEMBER = '2026-12-01T08:00:00.000Z';

test('builds a record directory holding the given rows with their ids', (t) => {
  const record = makeDecisionRecord(t, [
    {
      time: NOVEMBER,
      row: {
        kind: 'typed',
        project: '/project',
        session: 'session',
        question: 'Which name?',
        choice: 'decisions',
        quote: 'decisions',
        quoteTime: NOVEMBER,
      },
    },
    {
      time: DECEMBER,
      row: {
        kind: 'confirmation',
        project: '/project',
        session: 'session',
        confirms: '2026-11:1',
        quote: '3 ok',
        quoteTime: DECEMBER,
      },
    },
  ]);

  assert.deepEqual(record.ids, ['2026-11:1', '2026-12:1']);
  assert.deepEqual(readDecisionRows(record.directory), {
    rows: [
      {
        id: '2026-11:1',
        n: 1,
        time: NOVEMBER,
        project: '/project',
        session: 'session',
        kind: 'typed',
        question: 'Which name?',
        choice: 'decisions',
        quote: 'decisions',
        quoteTime: NOVEMBER,
      },
      {
        id: '2026-12:1',
        n: 1,
        time: DECEMBER,
        project: '/project',
        session: 'session',
        kind: 'confirmation',
        confirms: '2026-11:1',
        quote: '3 ok',
        quoteTime: DECEMBER,
      },
    ],
    unreadable: 0,
  });
});

test('leaves the directory to the first write when no rows are given', (t) => {
  const record = makeDecisionRecord(t);

  assert.deepEqual([record.ids, existsSync(record.directory)], [[], false]);
});

test('puts the directory inside the system temporary directory', (t) => {
  const { directory } = makeDecisionRecord(t, [
    {
      time: DECEMBER,
      row: {
        kind: 'typed',
        project: '/project',
        session: 'session',
        question: 'q',
        choice: 'c',
        quote: 'c',
        quoteTime: DECEMBER,
      },
    },
  ]);

  assert.deepEqual(
    [
      directory.startsWith(`${ tmpdir() }${ sep }`),
      readFileSync(join(directory, '.gitignore'), 'utf8'),
    ],
    [true, '*\n'],
  );
});
