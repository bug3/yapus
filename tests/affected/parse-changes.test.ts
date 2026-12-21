import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseChanges } from './parse-changes.ts';

test('reads an added file as an edit', () => {
  assert.deepEqual(
    parseChanges('A\0hooks/demo/new.ts\0', ''),
    [{ kind: 'edited', path: 'hooks/demo/new.ts' }],
  );
});

test('reads a modified file as an edit', () => {
  assert.deepEqual(
    parseChanges('M\0hooks/demo/a.ts\0', ''),
    [{ kind: 'edited', path: 'hooks/demo/a.ts' }],
  );
});

test('reads a deleted file as a deletion', () => {
  assert.deepEqual(
    parseChanges('D\0hooks/demo/gone.ts\0', ''),
    [{ kind: 'deleted', path: 'hooks/demo/gone.ts' }],
  );
});

test('reads a renamed file with both of its paths', () => {
  assert.deepEqual(parseChanges('R087\0hooks/demo/old.ts\0hooks/demo/new.ts\0', ''), [
    { kind: 'renamed', path: 'hooks/demo/new.ts', previous: 'hooks/demo/old.ts' },
  ]);
});

test('reads a type change as a retyping', () => {
  assert.deepEqual(parseChanges('T\0hooks/demo/link\0', ''), [
    { kind: 'retyped', path: 'hooks/demo/link' },
  ]);
});

test('reads a copied file as an edit of the copy', () => {
  assert.deepEqual(parseChanges('C100\0hooks/demo/a.ts\0hooks/demo/b.ts\0', ''), [
    { kind: 'edited', path: 'hooks/demo/b.ts' },
  ]);
});

test('reads an untracked file as an edit', () => {
  assert.deepEqual(
    parseChanges('', 'tests/demo/new.test.ts\0'),
    [{ kind: 'edited', path: 'tests/demo/new.test.ts' }],
  );
});

test('reads every record of a listing in order, the untracked files last', () => {
  assert.deepEqual(parseChanges(
    'M\0a.ts\0R100\0b.ts\0c.ts\0D\0d.ts\0A\0e.ts\0',
    'f.ts\0g.ts\0',
  ), [
    { kind: 'edited', path: 'a.ts' },
    { kind: 'renamed', path: 'c.ts', previous: 'b.ts' },
    { kind: 'deleted', path: 'd.ts' },
    { kind: 'edited', path: 'e.ts' },
    { kind: 'edited', path: 'f.ts' },
    { kind: 'edited', path: 'g.ts' },
  ]);
});

test('reads a path with spaces and a newline as it is', () => {
  assert.deepEqual(
    parseChanges('M\0docs/a b\nc.md\0', ''),
    [{ kind: 'edited', path: 'docs/a b\nc.md' }],
  );
});

test('reads no change from empty listings', () => {
  assert.deepEqual(parseChanges('', ''), []);
});
