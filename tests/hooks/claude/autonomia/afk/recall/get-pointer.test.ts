import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getPointer,
  MAX_CHARACTERS,
  POINTER_PATH,
} from '../../../../../../hooks/claude/autonomia/afk/recall/get-pointer.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const RUN_DIRECTORY = '.yapus/afk/claude/2026-11/s1/30T11-23-04Z';

test('puts the saved run text and the run directory into the approved line', () => {
  const text = 'An /afk run is active in this session. Read its run text again before your'
    + ' next step: `.yapus/afk/claude/2026-11/s1/30T11-23-04Z/run.md`. Its files are in'
    + ' `.yapus/afk/claude/2026-11/s1/30T11-23-04Z` under the project root.';

  assert.deepEqual(getPointer(POINTER_PATH, RUN_DIRECTORY), { kind: 'text', text });
});

// '{run-text}x{run-directory}' gives twice the run directory, '/run.md' and
// one x: 2 * 196 + 7 + 1 = 400.
test('gives a pointer of exactly 400 characters', (t) => {
  const path = writePointer(t, '{run-text}x{run-directory}\n');
  const runDirectory = 'd'.repeat(196);

  assert.deepEqual(getPointer(path, runDirectory), {
    kind: 'text',
    text: `${ runDirectory }/run.mdx${ runDirectory }`,
  });
  assert.equal(MAX_CHARACTERS, 400);
});

test('fails on a pointer of 401 characters', (t) => {
  const path = writePointer(t, '{run-text}xx{run-directory}\n');

  assert.deepEqual(getPointer(path, 'd'.repeat(196)), {
    kind: 'failure',
    detail: `the pointer has 401 characters, over 400; shorten the line in ${ path }`,
  });
});

test('keeps a run directory that holds a replacement pattern as it is', (t) => {
  const path = writePointer(t, '{run-text} {run-directory}');

  assert.deepEqual(getPointer(path, '/a/$&/$1'), {
    kind: 'text',
    text: '/a/$&/$1/run.md /a/$&/$1',
  });
});

for (const [name, text] of [
  ['a second line', '{run-text} {run-directory}\nmore\n'],
  ['no run text', '{run-directory}\n'],
  ['no run directory', '{run-text}\n'],
  ['a placeholder twice', '{run-text} {run-directory} {run-text}\n'],
] as const) {
  test(`fails on a pointer file with ${ name }`, (t) => {
    const path = writePointer(t, text);

    assert.deepEqual(getPointer(path, RUN_DIRECTORY), {
      kind: 'failure',
      detail: `${ path } does not hold one line with {run-text} and {run-directory}`,
    });
  });
}

test('fails on a pointer file it cannot read', (t) => {
  const path = join(makeTempDir(t), 'missing.md');
  const pointer = getPointer(path, RUN_DIRECTORY);

  assert.ok(pointer.kind === 'failure');
  assert.match(pointer.detail, /^cannot read .*missing\.md: ENOENT/u);
});

function writePointer(t: TestContext, text: string): string {
  const path = join(makeTempDir(t), 'pointer.md');

  writeFileSync(path, text);

  return path;
}
