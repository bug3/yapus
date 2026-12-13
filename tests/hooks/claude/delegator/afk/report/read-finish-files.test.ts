import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  OUTCOMES,
  readFinishFiles,
} from '../../../../../../hooks/claude/delegator/afk/report/read-finish-files.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const ITEM = {
  id: 'F1',
  text: 'tests pass',
  check: { kind: 'command', command: 'x', limitSeconds: 9 },
};
const FENCE = { text: 'docs', paths: ['docs/**'] };
const RESULTS = {
  checkedAt: 't',
  stamp: 's',
  items: [
    { id: 'F1', outcome: 'timeout', exitCode: 143 },
    { id: 'F2', outcome: 'guarded', tail: 'x' },
  ],
};

test('reads the items texts, the fences and the last check', (t) => {
  const directory = makeTempDir(t);
  const list = { items: [ITEM], fences: [FENCE] };

  writeFileSync(join(directory, 'finish.json'), JSON.stringify(list));
  writeFileSync(join(directory, 'finish-results.json'), JSON.stringify(RESULTS));

  assert.deepEqual(readFinishFiles(directory), {
    list: { kind: 'read', value: { items: [{ id: 'F1', text: 'tests pass' }], fences: [FENCE] } },
    results: { kind: 'read', value: RESULTS },
  });
});

test('reads missing files as absent', (t) => {
  assert.deepEqual(readFinishFiles(makeTempDir(t)), {
    list: { kind: 'absent' },
    results: { kind: 'absent' },
  });
});

test('reads a file that is not JSON or not of its form as invalid', (t) => {
  const directory = makeTempDir(t);
  const list = { items: [ITEM], fences: [{ text: 'x' }] };

  writeFileSync(join(directory, 'finish.json'), JSON.stringify(list));
  writeFileSync(join(directory, 'finish-results.json'), '{');

  assert.deepEqual(readFinishFiles(directory), {
    list: { kind: 'invalid' },
    results: { kind: 'invalid' },
  });
});

test('reads the asked outcome of an item', (t) => {
  const directory = makeTempDir(t);
  const results = {
    ...RESULTS,
    items: [{ id: 'F1', outcome: 'asked', askedFrom: 'fail', exitCode: 1 }],
  };

  writeFileSync(join(directory, 'finish-results.json'), JSON.stringify(results));

  assert.deepEqual(readFinishFiles(directory).results, { kind: 'read', value: results });
});

test('reads results with the outcome an ask hides on another outcome as invalid', (t) => {
  const directory = makeTempDir(t);

  writeFileSync(
    join(directory, 'finish-results.json'),
    JSON.stringify({ ...RESULTS, items: [{ id: 'F1', outcome: 'fail', askedFrom: 'fail' }] }),
  );

  assert.deepEqual(readFinishFiles(directory).results, { kind: 'invalid' });
});

test('reads results with an ask hiding an outcome no ask hides as invalid', (t) => {
  const directory = makeTempDir(t);

  writeFileSync(
    join(directory, 'finish-results.json'),
    JSON.stringify({ ...RESULTS, items: [{ id: 'F1', outcome: 'asked', askedFrom: 'pass' }] }),
  );

  assert.deepEqual(readFinishFiles(directory).results, { kind: 'invalid' });
});

test('reads the number of the last row the check read', (t) => {
  const directory = makeTempDir(t);
  const results = { ...RESULTS, lastRow: 0 };

  writeFileSync(join(directory, 'finish-results.json'), JSON.stringify(results));

  assert.deepEqual(readFinishFiles(directory).results, { kind: 'read', value: results });
});

test('refuses results whose lastRow is not a whole number', (t) => {
  const fractional = makeTempDir(t);
  const negative = makeTempDir(t);

  writeFileSync(
    join(fractional, 'finish-results.json'),
    JSON.stringify({ ...RESULTS, lastRow: 1.5 }),
  );
  writeFileSync(
    join(negative, 'finish-results.json'),
    JSON.stringify({ ...RESULTS, lastRow: -1 }),
  );

  assert.deepEqual(
    [readFinishFiles(fractional).results, readFinishFiles(negative).results],
    [{ kind: 'invalid' }, { kind: 'invalid' }],
  );
});

test('orders the outcomes the report counts with asked first, then pass', () => {
  assert.deepEqual(OUTCOMES, ['asked', 'pass', 'held', 'fail', 'timeout', 'guarded', 'unjudged']);
});

test('reads results with an unknown outcome as invalid', (t) => {
  const directory = makeTempDir(t);

  writeFileSync(
    join(directory, 'finish-results.json'),
    JSON.stringify({ ...RESULTS, items: [{ id: 'F1', outcome: 'skipped' }] }),
  );

  assert.deepEqual(readFinishFiles(directory).results, { kind: 'invalid' });
});
