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

test('puts the longest file beside no other while another part has less', () => {
  const files = ['a', 'b', 'c', 'long'];

  assert.deepEqual(getPart(files, { long: 5 }, { number: 1, count: 2 }), ['long']);
  assert.deepEqual(getPart(files, { long: 5 }, { number: 2, count: 2 }), ['a', 'b', 'c']);
});

test('puts every file in one part, in whatever order they are found', () => {
  const parts = [1, 2, 3].map((number) =>
    getPart(['d', 'b', 'a', 'c', 'e'], { c: 3 }, { number, count: 3 }));

  assert.deepEqual(parts, [['c'], ['a', 'd'], ['b', 'e']]);
});

test('prints the files that run against the real Codex CLI, and no other', () => {
  const { status, stdout } = run('live', '1/1');

  assert.equal(status, 0);
  assert.match(stdout, /^tests\/codex\/ordo\/live\.test\.ts$/m);
  assert.doesNotMatch(stdout, /^tests\/codex\/orchestra\/finish\.test\.ts$/m);
});

test('prints this file among all files', () => {
  assert.match(run('all', '1/1').stdout, /^tests\/parts\/get-part\.test\.ts$/m);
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
