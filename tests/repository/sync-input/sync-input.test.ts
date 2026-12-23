import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { getSyncInputs } from './get-sync-inputs.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');

test('hands every input of a synchronous child over as a file', () => {
  const calls = globSync('{hooks,tests}/**/*.ts', { cwd: ROOT })
    .flatMap((path) => getSyncInputs(path, readFileSync(join(ROOT, path), 'utf8')));

  assert.deepEqual(calls, []);
});

test('finds an input in the options of a synchronous child', () => {
  const text = 'const a = 1;\nspawnSync(\'git\', getArgs(a), {\n  cwd,\n  input,\n});\n'
    + 'execFileSync(\'cat\', [], { input: text });\n';

  assert.deepEqual(getSyncInputs('a.ts', text), ['a.ts:2: spawnSync', 'a.ts:6: execFileSync']);
});

test('finds an input behind a string that holds a bracket', () => {
  assert.deepEqual(getSyncInputs('a.ts', 'spawnSync(\'sh\', [\')\'], { input: text });\n'),
    ['a.ts:1: spawnSync']);
});

test('finds an input in options the file names or builds apart from the call', () => {
  const text = 'const options = { input: text } as const;\nspawnSync(\'a\', [], options);\n'
    + 'spawnSync(\'b\', [], { ...options, cwd });\n'
    + 'function getOptions() {\n  return { cwd, input: text };\n}\n'
    + 'execFileSync(\'c\', [], getOptions());\n';

  assert.deepEqual(getSyncInputs('a.ts', text),
    ['a.ts:2: spawnSync', 'a.ts:3: spawnSync', 'a.ts:7: execFileSync']);
});

test('passes a synchronous child with no input and the calls that replace it', () => {
  const text = 'spawnSync(\'git\', [input], { cwd });\nspawnWithInput(\'git\', [], { input });\n';

  assert.deepEqual(getSyncInputs('a.ts', text), []);
});
