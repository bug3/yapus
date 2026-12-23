import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { getSyncInputs } from './get-sync-inputs.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
// The files that hold such a call as text for a test of their own.
const EXAMPLES: readonly string[] = ['tests/repository/sync-input/sync-input.test.ts'];

test('hands every input of a synchronous child over as a file', () => {
  const calls = globSync('{hooks,tests}/**/*.ts', { cwd: ROOT })
    .filter((path) => !EXAMPLES.includes(path))
    .flatMap((path) => getSyncInputs(path, readFileSync(join(ROOT, path), 'utf8')));

  assert.deepEqual(calls, []);
});

test('finds an input in the options of a synchronous child', () => {
  const text = 'const a = 1;\nspawnSync(\'git\', getArgs(a), {\n  cwd,\n  input,\n});\n'
    + 'execFileSync(\'cat\', [], { input: text });\n';

  assert.deepEqual(getSyncInputs('a.ts', text), ['a.ts:2: spawnSync', 'a.ts:6: execFileSync']);
});

test('passes a synchronous child with no input and the calls that replace it', () => {
  const text = 'spawnSync(\'git\', [], { cwd });\nspawnWithInput(\'git\', [], { input });\n';

  assert.deepEqual(getSyncInputs('a.ts', text), []);
});
