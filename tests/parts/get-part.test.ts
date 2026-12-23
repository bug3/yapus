import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { getPart } from './get-part.ts';
import long from './long-files.json' with { type: 'json' };

const ROOT = join(import.meta.dirname, '..', '..');
const MAIN = join(import.meta.dirname, 'main.ts');
const TIMEOUT_MS = 10000;

test('puts the longest file beside no other while another part would end sooner', () => {
  const files = ['a', 'b', 'c', 'long'];

  assert.deepEqual(getPart(files, { long: 5 }, { number: 1, count: 2, atOnce: 1 }), ['long']);
  assert.deepEqual(getPart(files, { long: 5 }, { number: 2, count: 2, atOnce: 1 }),
    ['a', 'b', 'c']);
});

test('keeps a long file from starting last, since files start in the order of names', () => {
  const seconds = { a: 4, b: 4, c: 9, d: 8, z: 5 };
  const part = (number: number) =>
    getPart(Object.keys(seconds), seconds, { number, count: 2, atOnce: 2 });

  // By the sums alone c would stand behind a and b, and end at 13 in place of 9.
  assert.deepEqual([part(1), part(2)], [['a', 'c'], ['b', 'd', 'z']]);
});

test('puts every file in one part, in whatever order they are found', () => {
  const parts = [1, 2, 3].map((number) =>
    getPart(['d', 'b', 'a', 'c', 'e'], { c: 3 }, { number, count: 3, atOnce: 1 }));

  assert.deepEqual(parts.flat().sort(), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(parts[0], ['c']);
});

test('prints the files that run against the real Codex CLI, and no other', () => {
  const { status, stdout } = run('live', '1/1');

  assert.equal(status, 0);
  assert.match(stdout, /^--test-concurrency=3\ntests/);
  assert.match(stdout, /^tests\/codex\/ordo\/live\.test\.ts$/m);
  assert.doesNotMatch(stdout, /^tests\/codex\/orchestra\/finish\.test\.ts$/m);
});

test('prints this file among all files', () => {
  assert.match(run('all', '1/1').stdout, /^tests\/parts\/get-part\.test\.ts$/m);
});

test('refuses a part with no file left, which node --test would take for every file', () => {
  const { status, stdout, stderr } = run('live', '999/999');

  assert.deepEqual([status, stdout], [2, '']);
  assert.match(stderr, /no file is left for live 999\/999; use fewer parts/);
});

test('refuses a part past the count', () => {
  const { status, stdout, stderr } = run('all', '4/3');

  assert.deepEqual([status, stdout], [2, '']);
  assert.match(stderr, /takes all\|live <part>\/<count>/);
});

test('names only files that exist among the long ones', () => {
  const named = Object.values(long).flatMap((seconds) => Object.keys(seconds));

  assert.deepEqual(named.filter((file) => !existsSync(join(ROOT, file))), []);
});

function run(...args: readonly string[]) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8', timeout: TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'],
  });
}
