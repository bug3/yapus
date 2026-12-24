import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { readRules } from '../../../../../hooks/claude/orchestra/contract/read-rules.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

const RULE = /^Commit subject: .* Scopes: api; a new scope enters /;

test('gives a finisher the rule of the commit subject', async (t) => {
  const rules = await readRules('{"agent_type":"orchestra:finisher"}', makePlace(t));

  assert.equal(rules.length, 1);
  assert.match(rules[0] ?? '', RULE);
});

test('gives a plan-writer the rule of the commit subject', async (t) => {
  const rules = await readRules('{"agent_type":"orchestra:plan-writer"}', makePlace(t));

  assert.match(rules[0] ?? '', RULE);
});

test('gives an agent that words no commit subject none', async (t) => {
  assert.deepEqual(await readRules('{"agent_type":"orchestra:reader"}', makePlace(t)), []);
});

test('gives none in a project whose commits no hook judges', async (t) => {
  const place = { ...makePlace(t), projectDir: makeTempDir(t) };

  assert.deepEqual(await readRules('{"agent_type":"orchestra:finisher"}', place), []);
});

test('gives none for an input that is not JSON', async (t) => {
  assert.deepEqual(await readRules('', makePlace(t)), []);
});

// A project with one commit scope and a home of the test's own.
function makePlace(t: TestContext) {
  const projectDir = makeTempDir(t);
  const directory = join(projectDir, '.claude', 'yapus', 'ordo');

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'scopes.json'), '["api"]');

  return { projectDir, home: makeTempDir(t), env: process.env };
}
