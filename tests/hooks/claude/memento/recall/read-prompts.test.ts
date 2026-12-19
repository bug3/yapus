import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readPrompts } from '../../../../../hooks/shared/recall/read-prompts.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

test('reads the logged prompts in order and skips a line that is not one', (t) => {
  const path = join(makeTempDir(t), 's1.jsonl');

  writeFileSync(
    path,
    '{"time":"2026-12-01T10:00:01Z","prompt":"one"}\n{\n{"time":"2026-12-01T10:00:02Z"}\n[1]\n'
      + '{"time":"2026-12-01T10:00:03Z","prompt":"three"}\n',
  );

  assert.deepEqual(readPrompts(path), {
    kind: 'prompts',
    prompts: [
      { time: '2026-12-01T10:00:01Z', prompt: 'one' },
      { time: '2026-12-01T10:00:03Z', prompt: 'three' },
    ],
  });
});

// A plan line shares the session's file with the prompts and carries no prompt.
test('skips a plan line between two logged prompts', (t) => {
  const path = join(makeTempDir(t), 's1.jsonl');

  writeFileSync(
    path,
    '{"time":"2026-12-01T10:00:01Z","prompt":"one"}\n'
      + '{"time":"2026-12-01T10:00:02Z","plan":"2026-11/topic","file":"S1.md"}\n'
      + '{"time":"2026-12-01T10:00:03Z","prompt":"three"}\n',
  );

  assert.deepEqual(readPrompts(path), {
    kind: 'prompts',
    prompts: [
      { time: '2026-12-01T10:00:01Z', prompt: 'one' },
      { time: '2026-12-01T10:00:03Z', prompt: 'three' },
    ],
  });
});

test('skips a logged prompt whose time is no date', (t) => {
  const path = join(makeTempDir(t), 's1.jsonl');

  writeFileSync(
    path,
    '{"time":"t1","prompt":"one"}\n{"time":"","prompt":"two"}\n'
      + '{"time":"2026-12-01T10:00:03Z","prompt":"three"}\n',
  );

  assert.deepEqual(readPrompts(path), {
    kind: 'prompts',
    prompts: [{ time: '2026-12-01T10:00:03Z', prompt: 'three' }],
  });
});

test('returns missing when the session has no log', (t) => {
  assert.deepEqual(readPrompts(join(makeTempDir(t), 's1.jsonl')), { kind: 'missing' });
});

test('fails with the path when the log cannot be read', (t) => {
  const path = join(makeTempDir(t), 's1.jsonl');

  mkdirSync(path);

  const read = readPrompts(path);

  assert.ok(read.kind === 'failure');
  assert.match(read.detail, /^cannot read .*s1\.jsonl: EISDIR/u);
});
