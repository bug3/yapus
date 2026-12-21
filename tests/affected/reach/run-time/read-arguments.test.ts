import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readArguments, readDefinition } from './read-arguments.ts';

test('splits a call at its top-level commas', () => {
  const code = "join(ROOT, read(a, b), ['x', 'y'], { c: 1, d: 2 })";

  assert.deepEqual(readArguments(code, 4), ['ROOT', 'read(a, b)', "['x', 'y']", '{ c: 1, d: 2 }']);
});

test('skips a bracket and a comma inside a string or a template', () => {
  assert.deepEqual(readArguments("run('),', `a(${ b }`)", 3), ["'),'", '`a(${ b }`']);
});

test('reads no arguments from a call that does not close', () => {
  assert.equal(readArguments("join(ROOT, 'a'", 4), undefined);
});

test('reads a definition on one line up to its semicolon', () => {
  assert.equal(readDefinition("const DIR = 'standards'; run();\n", 'DIR'), "'standards'");
});

test('reads a definition over several lines up to the line end that closes it', () => {
  const code = "const DIR = join(\n  ROOT,\n  'standards',\n)\nrun(DIR);\n";

  assert.equal(readDefinition(code, 'DIR'), "join(\n  ROOT,\n  'standards',\n)");
});

test('reads a definition with a type annotation', () => {
  assert.equal(readDefinition("const DIR: string = 'standards';\n", 'DIR'), "'standards'");
});

test('reads no definition of a name the code does not define', () => {
  assert.equal(readDefinition("const OTHER = 'standards';\n", 'DIR'), undefined);
});
