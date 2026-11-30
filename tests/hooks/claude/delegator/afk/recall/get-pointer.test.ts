import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getPointer,
  MAX_CHARACTERS,
  POINTER_PATH,
  RUN_TEXT_PATH,
} from '../../../../../../hooks/claude/delegator/afk/recall/get-pointer.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const RUN_DIRECTORY = '.yapus/afk/2026-11/30T11-23-04Z_s1';

test('puts the run text and the run directory into the approved line', () => {
  const text = 'An /afk run is active in this session. Read its run text again before your'
    + ` next step: \`${ RUN_TEXT_PATH }\`. Its files are in \`${ RUN_DIRECTORY }\` under the`
    + ' project root.';

  assert.deepEqual(getPointer(POINTER_PATH, RUN_DIRECTORY), { kind: 'text', text });
});

test('names the run text of the start of a run', () => {
  assert.equal(
    RUN_TEXT_PATH,
    join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks', 'claude', 'delegator',
      'afk', 'command', 'run.md'),
  );
});

test('gives a pointer of exactly 400 characters', (t) => {
  const path = writePointer(t, '{run-text}{run-directory}\n');
  const runDirectory = 'd'.repeat(MAX_CHARACTERS - RUN_TEXT_PATH.length);

  assert.deepEqual(getPointer(path, runDirectory), {
    kind: 'text',
    text: `${ RUN_TEXT_PATH }${ runDirectory }`,
  });
});

test('fails on a pointer of 401 characters', (t) => {
  const path = writePointer(t, '{run-text}{run-directory}\n');
  const runDirectory = 'd'.repeat(MAX_CHARACTERS + 1 - RUN_TEXT_PATH.length);

  assert.deepEqual(getPointer(path, runDirectory), {
    kind: 'failure',
    detail: 'the pointer has 401 characters, over 400; install the plugin under a shorter path'
      + ` than ${ RUN_TEXT_PATH }`,
  });
});

test('keeps a run directory that holds a replacement pattern as it is', (t) => {
  const path = writePointer(t, '{run-text} {run-directory}');

  assert.deepEqual(getPointer(path, '/a/$&/$1'), {
    kind: 'text',
    text: `${ RUN_TEXT_PATH } /a/$&/$1`,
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
