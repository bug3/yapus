import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getBaseName, getDirectory, joinPath, normalizePath } from './normalize-path.ts';

test('normalizes an empty path to a dot', () => {
  assert.equal(normalizePath(''), '.');
});

test('drops dot and empty segments', () => {
  assert.equal(normalizePath('./a/./b//c/'), 'a/b/c');
});

test('resolves a parent segment against the one before it', () => {
  assert.equal(normalizePath('a/b/../c'), 'a/c');
});

test('normalizes a path that climbs back to its start to a dot', () => {
  assert.equal(normalizePath('a/..'), '.');
});

test('keeps the parent segments of a relative path that leaves its start', () => {
  assert.equal(normalizePath('../../a/..'), '../..');
});

test('drops the parent segments above an absolute root', () => {
  assert.equal(normalizePath('/../a'), '/a');
});

test('keeps two leading slashes', () => {
  assert.equal(normalizePath('//a/b'), '//a/b');
});

test('folds three leading slashes into one', () => {
  assert.equal(normalizePath('///a/b'), '/a/b');
});

test('joins parts with one slash', () => {
  assert.equal(joinPath('a', 'b/', 'c'), 'a/b/c');
});

test('joins without normalizing', () => {
  assert.equal(joinPath('a', '..', './b'), 'a/.././b');
});

test('joins a part to an empty first part without a slash', () => {
  assert.equal(joinPath('', 'b'), 'b');
});

test('starts the join over at an absolute part', () => {
  assert.equal(joinPath('a', '/b', 'c'), '/b/c');
});

test('takes the folder of a path', () => {
  assert.equal(getDirectory('a/b/c.ts'), 'a/b');
});

test('takes an empty folder for a bare name', () => {
  assert.equal(getDirectory('c.ts'), '');
});

test('keeps the root as the folder of a file at the root', () => {
  assert.equal(getDirectory('/c.ts'), '/');
});

test('drops the trailing slashes of a folder', () => {
  assert.equal(getDirectory('a//c.ts'), 'a');
});

test('takes the base name of a path', () => {
  assert.equal(getBaseName('a/b/c.ts'), 'c.ts');
});

test('takes a bare name as its base name', () => {
  assert.equal(getBaseName('c.ts'), 'c.ts');
});
