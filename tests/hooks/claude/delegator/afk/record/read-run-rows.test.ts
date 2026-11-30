import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readRunRows } from '../../../../../../hooks/claude/delegator/afk/record/read-run-rows.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

test('reads no rows when record.jsonl does not exist', (t) => {
  assert.deepEqual(readRunRows(makeTempDir(t)), []);
});

test('reads each row with its number, kind and fields, leaving out torn lines', (t) => {
  const runDirectory = makeTempDir(t);
  const skip = { n: 1, time: 't', kind: 'skip', command: 'git push' };
  const hold = { n: 3, time: 't', kind: 'hold', item: 'F1', row: 1 };

  writeFileSync(
    join(runDirectory, 'record.jsonl'),
    [
      JSON.stringify(skip),
      '{"n":2,"kind":"dec',
      '[1]',
      '{"n":0,"kind":"skip"}',
      '{"n":2.5,"kind":"skip"}',
      '{"n":2}',
      JSON.stringify(hold),
      '',
    ].join('\n'),
  );

  assert.deepEqual(readRunRows(runDirectory), [
    { n: 1, kind: 'skip', fields: skip },
    { n: 3, kind: 'hold', fields: hold },
  ]);
});
