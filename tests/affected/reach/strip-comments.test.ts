import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readReach } from './read-reach.ts';
import { stripComments } from './strip-comments.ts';

const TEST = 'tests/demo/run.test.ts';

test('keeps a file a comment names out of the reach of a test', () => {
  const text = "// Mirrors './mirror.ts' without importing it.\nexport const x = 1;\n";
  const reach = readReach([TEST, 'tests/demo/mirror.ts'], (path) =>
    ({ kind: 'text', text: path === TEST ? text : '' }));

  assert.equal(reach.reachers.get('tests/demo/mirror.ts'), undefined);
});

test('removes a line comment from code', () => {
  assert.equal(stripComments('a.ts', "  // see './b.ts'\nconst x = 1;\n"), '\nconst x = 1;\n');
});

test('removes a block comment from code', () => {
  assert.equal(
    stripComments('a.mjs', "/*\n * see './b.ts'\n */\nconst x = 1;\n"),
    '\nconst x = 1;\n',
  );
});

test('removes a comment after the end of a statement', () => {
  assert.equal(stripComments('a.js', "const x = 1; // see './b.ts'\n"), 'const x = 1;\n');
});

test('keeps a double slash inside a string', () => {
  assert.equal(
    stripComments('a.ts', "fetch('https://example.com/b.ts');\n"),
    "fetch('https://example.com/b.ts');\n",
  );
});

test('keeps a double slash after a word', () => {
  assert.equal(stripComments('a.ts', 'const url = base // b.ts\n'), 'const url = base // b.ts\n');
});

test('removes a comment from a shell script and keeps its shebang', () => {
  assert.equal(
    stripComments('hooks/run.sh', '#!/bin/sh\n# see b.ts\nexec node a.ts\n'),
    '#!/bin/sh\n\nexec node a.ts\n',
  );
});

test('removes a comment from a git hook without an extension', () => {
  assert.equal(
    stripComments('hooks/git/pre-commit', '# see b.ts\nexec node a.ts\n'),
    '\nexec node a.ts\n',
  );
});

test('keeps a hash line in a file that is neither code nor shell', () => {
  assert.equal(stripComments('docs/page.md', '# Title b.ts\n'), '# Title b.ts\n');
});

test('keeps a hash line in a file with an extension under the git hooks', () => {
  assert.equal(stripComments('hooks/git/run/main.md', '# Title b.ts\n'), '# Title b.ts\n');
});
