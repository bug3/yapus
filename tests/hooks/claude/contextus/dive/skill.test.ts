import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..', '..');
const SKILL = join(ROOT, 'plugins', 'contextus', 'skills', 'dive-report', 'SKILL.md');

test('holds the dive-report skill that runs the program on its arguments', () => {
  assert.equal(readFileSync(SKILL, 'utf8'), [
    '---',
    'name: dive-report',
    'description: Report the workflow agents, tokens, time, models and tools of one workflow run per stage, and its web fetches per host',
    'argument-hint: <run directory>',
    'allowed-tools: Bash(bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/contextus/dive:*)',
    '---',
    '',
    '!`bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/contextus/dive $ARGUMENTS`',
    '',
    'When the person asked for this, show them the report above as it is and add nothing. '
      + 'When you ran it for a step of your own, take from the report what the step needs and '
      + 'go on.',
    '',
  ].join('\n'));
});
