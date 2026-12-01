import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  appendDecisionRow,
} from '../../../../../../hooks/claude/delegator/decisions/store/append-decision-row.ts';
import type {
  NewDecisionRecordRow,
} from '../../../../../../hooks/claude/delegator/decisions/store/decision-row-kinds.ts';
import {
  readDecisionRows,
} from '../../../../../../hooks/claude/delegator/decisions/store/read-decision-rows.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const MODULE = join(
  import.meta.dirname,
  '..', '..', '..', '..', '..', '..',
  'hooks', 'claude', 'delegator', 'decisions', 'store', 'append-decision-row.ts',
);
const NOVEMBER = '2026-11-30T12:00:00.000Z';
const DECEMBER = '2026-12-01T08:00:00.000Z';
const WRITERS = 2;
const ROWS_PER_WRITER = 25;
const STALE_SECONDS = 60;
const NUMBER = /"n":(\d+),/u;
const ROW: NewDecisionRecordRow = {
  kind: 'typed',
  project: '/project',
  session: 'session',
  question: 'Which name?',
  choice: 'decisions',
  quote: 'decisions',
  quoteTime: NOVEMBER,
};

test('numbers rows from 1 in each month file and gives them the month and number as id', (t) => {
  const directory = join(makeTempDir(t), 'decisions');
  const ids = [
    appendDecisionRow(directory, ROW, NOVEMBER),
    appendDecisionRow(directory, ROW, NOVEMBER),
    appendDecisionRow(directory, ROW, DECEMBER),
  ];

  assert.deepEqual(ids, ['2026-11:1', '2026-11:2', '2026-12:1']);
});

test('writes the row as one JSON line with its id, number and time first', (t) => {
  const directory = makeTempDir(t);

  appendDecisionRow(directory, ROW, DECEMBER);

  assert.equal(
    readFileSync(join(directory, '2026-12.jsonl'), 'utf8'),
    `{"id":"2026-12:1","n":1,"time":"${ DECEMBER }","kind":"typed","project":"/project",`
      + '"session":"session","question":"Which name?","choice":"decisions",'
      + `"quote":"decisions","quoteTime":"${ NOVEMBER }"}\n`,
  );
});

test('creates the directory and its ignore file of everything at the first write', (t) => {
  const directory = join(makeTempDir(t), 'config', '.yapus', 'decisions');

  appendDecisionRow(directory, ROW, DECEMBER);

  assert.deepEqual(
    [readdirSync(directory).sort(), readFileSync(join(directory, '.gitignore'), 'utf8')],
    [['.gitignore', '2026-12.jsonl'], '*\n'],
  );
});

test('numbers one past the highest number, a line of an unknown kind included', (t) => {
  const directory = makeTempDir(t);

  writeFileSync(
    join(directory, '2026-12.jsonl'),
    '{"id":"2026-12:4","n":4,"kind":"later"}\nnot json\n',
  );

  assert.equal(appendDecisionRow(directory, ROW, DECEMBER), '2026-12:5');
});

// A spread of one argument per line into one call passes the call stack at
// about 120,000 arguments.
test('numbers one past the highest number in a month file of 300,000 lines', (t) => {
  const directory = makeTempDir(t);

  writeFileSync(
    join(directory, '2026-12.jsonl'),
    `${ '{"n":1}\n'.repeat(299_999) }{"n":300000}\n`,
  );

  assert.equal(appendDecisionRow(directory, ROW, DECEMBER), '2026-12:300001');
});

test('starts the row on a line of its own after a line a writer left torn', (t) => {
  const directory = makeTempDir(t);
  const path = join(directory, '2026-12.jsonl');

  writeFileSync(path, '{"id":"2026-12:1","n":1,"time":"2026');

  const ids = [
    appendDecisionRow(directory, ROW, DECEMBER),
    appendDecisionRow(directory, ROW, DECEMBER),
  ];

  const { rows, unreadable } = readDecisionRows(directory);

  assert.deepEqual(
    [ids, rows.map((row) => row.id), unreadable],
    [['2026-12:1', '2026-12:2'], ['2026-12:1', '2026-12:2'], 1],
  );
});

test('gives every row of two writer processes started at once a number of its own', async (t) => {
  const directory = makeTempDir(t);
  const script = `import { appendDecisionRow } from ${ JSON.stringify(MODULE) };\n`
    + `for (let i = 0; i < ${ String(ROWS_PER_WRITER) }; i += 1) {\n`
    + `  appendDecisionRow(${ JSON.stringify(directory) }, ${ JSON.stringify(ROW) }, `
    + `'${ DECEMBER }');\n`
    + '}\n';
  const exits = await Promise.all(Array.from({ length: WRITERS }, async () => runScript(script)));
  const numbers = readFileSync(join(directory, '2026-12.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => Number(NUMBER.exec(line)?.[1]))
    .sort((left, right) => left - right);

  assert.deepEqual(exits, [0, 0]);
  assert.deepEqual(numbers, Array.from(Array(WRITERS * ROWS_PER_WRITER).keys(), (n) => n + 1));
  assert.equal(existsSync(join(directory, '2026-12.jsonl.lock')), false);
});

test('takes over a lock a writer that died left a minute ago', (t) => {
  const directory = makeTempDir(t);
  const lock = join(directory, '2026-12.jsonl.lock');
  const past = Date.now() / 1000 - STALE_SECONDS;

  writeFileSync(lock, '');
  utimesSync(lock, past, past);

  assert.equal(appendDecisionRow(directory, ROW, DECEMBER), '2026-12:1');
  assert.equal(existsSync(lock), false);
});

async function runScript(script: string): Promise<number | null> {
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script], {
    stdio: 'inherit',
  });

  return new Promise((resolve) => {
    child.on('close', resolve);
  });
}
