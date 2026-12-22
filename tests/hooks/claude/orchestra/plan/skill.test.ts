import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '../../../../..');
const SKILL = join(ROOT, 'plugins/orchestra/skills/write-plan/SKILL.md');
const COMMAND = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/hybrid/lines';
const ARGS = '"${CLAUDE_PLUGIN_DATA}" "${CLAUDE_SESSION_ID}" write-plan';

test('allows the hybrid lines command and runs it last in write-plan', () => {
  const lines = readFileSync(SKILL, 'utf8').trimEnd().split('\n');

  assert.equal(lines[3], `allowed-tools: Bash(${ COMMAND }:*)`);
  assert.equal(lines.length, 27);
  assert.deepEqual(lines.slice(-2), ['', `!\`${ COMMAND } ${ ARGS }\``]);
});
