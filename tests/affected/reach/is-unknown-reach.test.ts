import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TextFile } from './find-hops.ts';
import { isUnknownReach } from './is-unknown-reach.ts';

const TEST = 'tests/demo/run.test.ts';
const HELPER = 'tests/demo/helper.ts';
// Climbs from tests/demo/ to the root; from this file it stops below it.
const NAMES_ROOT = "const top = join(import.meta.dirname, '..', '..');\n";

test('marks a test that names the root and lists the tracked files', () => {
  const side = [makeFile(TEST, `${ NAMES_ROOT }const paths = listFiles(top);\n`)];

  assert.equal(isUnknownReach(side), true);
});

test('marks a test that names the root and reads the git tree', () => {
  const side = [makeFile(TEST, `${ NAMES_ROOT }git(top, ['ls-tree', '-r', 'HEAD']);\n`)];

  assert.equal(isUnknownReach(side), true);
});

test('marks a test whose helper lists the files of a root the test names', () => {
  const side = [
    makeFile(TEST, NAMES_ROOT),
    makeFile(HELPER, 'export const all = listModules(dir);\n'),
  ];

  assert.equal(isUnknownReach(side), true);
});

test('marks a product file that names the root and reads the git tree', () => {
  const side = [makeFile('hooks/demo/list.ts', `${ NAMES_ROOT }run(['ls-files']);\n`)];

  assert.equal(isUnknownReach(side), true);
});

test('does not mark a listing without the root named', () => {
  const side = [makeFile(TEST, 'const paths = listFiles(makeTempRepo(t));\n')];

  assert.equal(isUnknownReach(side), false);
});

test('does not mark a join that stops below the root beside a listing', () => {
  const side = [makeFile(TEST, "const top = join(import.meta.dirname, '..');\nlistFiles(top);\n")];

  assert.equal(isUnknownReach(side), false);
});

test('does not mark a test whose only listing is the listing helper itself', () => {
  const side = [
    makeFile(TEST, NAMES_ROOT),
    makeFile(
      'tests/helpers/list-files.ts',
      "export function listFiles(dir) { return git(dir, ['ls-files']); }\n",
    ),
  ];

  assert.equal(isUnknownReach(side), false);
});

test('does not mark a function whose name only ends like a listing', () => {
  const side = [makeFile(TEST, `${ NAMES_ROOT }const paths = relistFiles(top);\n`)];

  assert.equal(isUnknownReach(side), false);
});

function makeFile(path: string, text: string): TextFile {
  return { path, text, code: text };
}
