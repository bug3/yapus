import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '../../../../..');
const DIRECTORY = join(ROOT, 'plugins/orchestra/skills/write-plan');
const SKILL = join(DIRECTORY, 'SKILL.md');
const COMMAND = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/hybrid/lines';
const ARGS = '"${CLAUDE_PLUGIN_DATA}" "${CLAUDE_SESSION_ID}" write-plan';

test('allows the hybrid lines command and runs it last in write-plan', () => {
  const lines = readFileSync(SKILL, 'utf8').trimEnd().split('\n');

  assert.equal(lines[3], `allowed-tools: Bash(${ COMMAND }:*)`);
  assert.deepEqual(lines.slice(-2), ['', `!\`${ COMMAND } ${ ARGS }\``]);
});

test('names the file on master plans by the directory the skill is loaded from', () => {
  const names = [...readFileSync(SKILL, 'utf8').matchAll(/`([^`]*master-plan\.md)`/gu)]
    .map((match) => match[1]);

  assert.deepEqual(names, ['${CLAUDE_SKILL_DIR}/master-plan.md']);
  assert.ok(existsSync(join(DIRECTORY, 'master-plan.md')));
});
