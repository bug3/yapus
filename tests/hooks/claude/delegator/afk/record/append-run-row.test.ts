import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  appendRunRow,
  appendRunRowWithin,
} from '../../../../../../hooks/claude/delegator/afk/record/append-run-row.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const MODULE = join(
  import.meta.dirname,
  '..', '..', '..', '..', '..', '..',
  'hooks', 'claude', 'delegator', 'afk', 'record', 'append-run-row.ts',
);
const TIME = '2026-11-30T12:00:00.000Z';
const WRITERS = 8;
const ROWS_PER_WRITER = 25;
const STALE_SECONDS = 60;
const API_STEP = { kind: 'api-step', command: 'KEY=x node a.js' } as const;
const STEP_LIMIT = 3;

test('numbers the first row 1 and each next row one past the highest', (t) => {
  const runDirectory = makeTempDir(t);
  const first = appendRunRow(runDirectory, { kind: 'revision', hash: 'h', reason: 'r' }, TIME);

  writeFileSync(join(runDirectory, 'record.jsonl'), '{"n":7,"time":"t","kind":"skip"}\n', {
    flag: 'a',
  });
  const next = appendRunRow(runDirectory, { kind: 'hold', item: 'F1', row: 7 }, TIME);

  assert.deepEqual([first, next], [1, 8]);
  assert.equal(
    readFileSync(join(runDirectory, 'record.jsonl'), 'utf8'),
    `{"n":1,"time":"${ TIME }","kind":"revision","hash":"h","reason":"r"}\n`
      + '{"n":7,"time":"t","kind":"skip"}\n'
      + `{"n":8,"time":"${ TIME }","kind":"hold","item":"F1","row":7}\n`,
  );
});

test('gives every row of writers in parallel processes a number of its own', async (t) => {
  const runDirectory = makeTempDir(t);
  const script = `import { appendRunRow } from ${ JSON.stringify(MODULE) };\n`
    + `for (let i = 0; i < ${ String(ROWS_PER_WRITER) }; i += 1) {\n`
    + `  appendRunRow(${ JSON.stringify(runDirectory) }, `
    + `{ kind: 'revision', hash: 'h', reason: 'r' }, '${ TIME }');\n`
    + '}\n';
  const exits = await Promise.all(Array.from({ length: WRITERS }, async () => runScript(script)));
  const numbers = readFileSync(join(runDirectory, 'record.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => Number(line.slice('{"n":'.length, line.indexOf(','))))
    .sort((left, right) => left - right);

  assert.deepEqual(exits, Array.from({ length: WRITERS }, () => 0));
  assert.deepEqual(numbers, Array.from(Array(WRITERS * ROWS_PER_WRITER).keys(), (n) => n + 1));
  assert.equal(existsSync(join(runDirectory, 'record.jsonl.lock')), false);
});

test('takes over a lock a writer that died left a minute ago', (t) => {
  const runDirectory = makeTempDir(t);
  const lock = join(runDirectory, 'record.jsonl.lock');
  const past = Date.now() / 1000 - STALE_SECONDS;

  writeFileSync(lock, '');
  utimesSync(lock, past, past);

  assert.equal(appendRunRow(runDirectory, { kind: 'revision', hash: 'h', reason: 'r' }, TIME), 1);
  assert.equal(existsSync(lock), false);
});

test('appends an API step row numbered after every row while its kind is under the limit', (t) => {
  const runDirectory = makeTempDir(t);

  appendRunRow(runDirectory, { kind: 'revision', hash: 'h', reason: 'r' }, TIME);

  assert.deepEqual([
    appendRunRowWithin(runDirectory, API_STEP, { time: TIME, limit: 2 }),
    appendRunRowWithin(runDirectory, API_STEP, { time: TIME, limit: 2 }),
  ], [2, 3]);
});

test('returns undefined and appends no API step row at its limit', (t) => {
  const runDirectory = makeTempDir(t);
  const record = join(runDirectory, 'record.jsonl');

  appendRunRowWithin(runDirectory, API_STEP, { time: TIME, limit: 1 });
  const before = readFileSync(record, 'utf8');

  assert.deepEqual([
    appendRunRowWithin(runDirectory, API_STEP, { time: TIME, limit: 1 }),
    appendRunRowWithin(makeTempDir(t), API_STEP, { time: TIME, limit: 0 }),
    readFileSync(record, 'utf8'),
  ], [undefined, undefined, before]);
});

test('gives writers in parallel processes no more API step rows than the limit', async (t) => {
  const runDirectory = makeTempDir(t);
  const script = `import { appendRunRowWithin } from ${ JSON.stringify(MODULE) };\n`
    + `for (let i = 0; i < ${ String(ROWS_PER_WRITER) }; i += 1) {\n`
    + `  appendRunRowWithin(${ JSON.stringify(runDirectory) }, ${ JSON.stringify(API_STEP) }, `
    + `{ time: '${ TIME }', limit: ${ String(STEP_LIMIT) } });\n`
    + '}\n';
  const exits = await Promise.all(Array.from({ length: WRITERS }, async () => runScript(script)));

  assert.deepEqual(exits, Array.from({ length: WRITERS }, () => 0));
  assert.equal(
    readFileSync(join(runDirectory, 'record.jsonl'), 'utf8'),
    `{"n":1,"time":"${ TIME }","kind":"api-step","command":"KEY=x node a.js"}\n`
      + `{"n":2,"time":"${ TIME }","kind":"api-step","command":"KEY=x node a.js"}\n`
      + `{"n":3,"time":"${ TIME }","kind":"api-step","command":"KEY=x node a.js"}\n`,
  );
});

async function runScript(script: string): Promise<number | null> {
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script], {
    stdio: 'inherit',
  });

  return new Promise((resolve) => {
    child.on('close', resolve);
  });
}
