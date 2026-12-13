import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  type Component,
  type Dependency,
  getPluginBoundaries,
  type Registration,
} from './get-plugin-boundaries.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const BOUNDARIES = getPluginBoundaries(ROOT);
const SESSION = 'startup|resume|clear|compact|fork';
const DOOR_FALLBACK = ' || { [ -e "${CLAUDE_PLUGIN_DATA}/afk-active" ] && exit 2; exit 0; }';
const STOP_LOG = ' 2>>"${CLAUDE_PLUGIN_DATA}/afk-stop-errors.log"';
const STOP_FALLBACK = ' || { [ -e "${CLAUDE_PLUGIN_DATA}/afk-active" ] || exit 0; '
  + 'n=$(cat "${CLAUDE_PLUGIN_DATA}/afk-stop-fallbacks" 2>/dev/null) || n=0; '
  + 'case "$n" in 0 | 1 | 2) ;; *) exit 0 ;; esac; '
  + 'echo $((n + 1)) >"${CLAUDE_PLUGIN_DATA}/afk-stop-fallbacks" || exit 0; '
  + 'printf \'{"decision":"block","reason":"the afk stop hook could not run; its error is in '
  + '%s/afk-stop-errors.log. The run goes on: run the finish check of the run text as your next '
  + 'step and go on with the work."}\\n\' "${CLAUDE_PLUGIN_DATA}"; }';
const PASS = ' || exit 0';

// The dependencies between the plugins once the division is done; an edge
// is expected while the marketplace lists both its plugins.
const DEPENDENCIES: readonly Dependency[] = [
  ['autonomia', 'contextus'],
  ['contextus', 'memento'],
  ['contextus', 'orchestra'],
];

const REGISTRATIONS: readonly Registration[] = [
  ['autonomia', 'PermissionRequest', '*', '', 'claude/delegator/afk/door', '60', 'block',
    DOOR_FALLBACK],
  ['autonomia', 'PreToolUse', '*', '', 'claude/delegator/afk/door', '60', 'block',
    DOOR_FALLBACK],
  ['autonomia', 'SessionStart', 'compact', '', 'claude/delegator/afk/recall', '30', '', ''],
  ['autonomia', 'Stop', '', '', 'claude/delegator/afk/stop', '3600', '',
    `${ STOP_LOG }${ STOP_FALLBACK }`],
  ['autonomia', 'StopFailure', '', '', 'claude/delegator/afk/stop', '3600', '', STOP_LOG],
  ['autonomia', 'SubagentStop', '^delegator:diff-reviewer$', '', 'claude/delegator/afk/verdict',
    '10', '', PASS],
  ['autonomia', 'UserPromptSubmit', '', '', 'claude/delegator/afk/prompt', '10', '', PASS],
  ['contextus', 'PreToolUse', 'Write', '', 'claude/gates/research', '10', '',
    getGateFallback('research')],
  ['delegator', 'PostToolUse', 'Agent', '', 'claude/delegator/end', '10', '', ''],
  ['delegator', 'PostToolUse', 'SendMessage', '', 'claude/delegator/resume', '10', '', ''],
  ['delegator', 'PreToolUse', 'Agent', '', 'claude/gates/launch', '10', 'block', ''],
  ['delegator', 'PreToolUse', 'Bash', 'Bash(gh *)', 'claude/gates/gh', '10', 'block', ''],
  ['delegator', 'SessionStart', SESSION, '', 'claude/delegator/hunt/start', '30', '', ''],
  ['delegator', 'SessionStart', SESSION, '', 'claude/delegator/policy', '30', '', ''],
  ['delegator', 'SubagentStart', '^delegator:', '', 'claude/delegator/contract', '10', '', ''],
  ['delegator', 'SubagentStop', '^delegator:|^fork$', '', 'claude/gates/return', '10', 'block',
    ''],
  ['memento', 'PostToolUse', 'Write|Edit', 'Edit(**/.yapus/plans/**)',
    'claude/delegator/link', '10', '', ''],
  ['memento', 'PostToolUse', 'Write|Edit', 'Write(**/.yapus/plans/**)',
    'claude/delegator/link', '10', '', ''],
  ['memento', 'PostToolUse', '^AskUserQuestion$', '', 'claude/delegator/decisions/capture',
    '10', '', PASS],
  ['memento', 'PreToolUse', 'Write|Edit', 'Edit(**/projects/*/memory/**)',
    'claude/gates/memory', '10', '', getGateFallback('memory')],
  ['memento', 'PreToolUse', 'Write|Edit', 'Write(**/projects/*/memory/**)',
    'claude/gates/memory', '10', '', getGateFallback('memory')],
  ['memento', 'SessionStart', 'compact', '', 'claude/delegator/recall', '30', '', ''],
  ['memento', 'SessionStart', SESSION, '', 'claude/delegator/decisions/start', '30', '', ''],
  ['memento', 'SessionStart', SESSION, '', 'claude/delegator/memory/start', '30', '', ''],
  ['memento', 'UserPromptSubmit', '', '', 'claude/delegator/remember', '10', '', PASS],
  ['ordo', 'PreToolUse', 'Write|Edit', '', 'claude/dashes', '10', 'block', ''],
  ['ordo', 'SessionStart', SESSION, '', 'claude/ordo/check', '30', '',
    ' "${CLAUDE_PLUGIN_ROOT}"'],
  ['ordo', 'SessionStart', SESSION, '', 'claude/ordo/scopes', '30', '', ''],
];

const COMPONENTS: readonly Component[] = [
  ['autonomia', 'skills', 'afk'],
  ['contextus', 'skills', 'discussion'],
  ['contextus', 'skills', 'dive-report'],
  ['contextus', 'workflows', 'deep-dive'],
  ...[
    'bug-hunter', 'builder', 'diff-reviewer', 'finisher', 'mcp-operator', 'plan-reviewer',
    'plan-writer', 'reader', 'research-writer', 'runner', 'web-researcher',
  ].map((name) => ['delegator', 'agents', name] as const),
  ...[
    'agent-limit', 'agent-report', 'bug-hunt', 'status', 'switch', 'write-plan',
  ].map((name) => ['delegator', 'skills', name] as const),
  ['memento', 'skills', 'organize'],
  ['memento', 'skills', 'upgrade'],
  ...['exclude', 'include', 'machine', 'repo', 'upgrade']
    .map((name) => ['ordo', 'skills', name] as const),
];

test('registers each hook command once, in the plugin that owns it', () => {
  assert.deepEqual(BOUNDARIES.registrations, REGISTRATIONS);
});

test('holds each skill, agent and workflow once, in the plugin that owns it', () => {
  assert.deepEqual(BOUNDARIES.components, COMPONENTS);
});

test('gives every listed plugin its runtime link', () => {
  assert.deepEqual(BOUNDARIES.withoutRuntime, []);
});

test('declares exactly the dependencies between the plugins present, with no cycle', () => {
  const present = new Set(BOUNDARIES.plugins);
  const expected = DEPENDENCIES.filter((edge) => edge.every((plugin) => present.has(plugin)));

  assert.deepEqual([BOUNDARIES.dependencies, BOUNDARIES.cycle], [expected, []]);
});

function getGateFallback(gate: string): string {
  return ` 2>>"\${CLAUDE_PLUGIN_DATA}/${ gate }-gate-errors.log"`
    + ` || bash "\${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/gates/${ gate } 2>/dev/null${
      PASS }`;
}
