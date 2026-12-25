import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { runGit } from '../../helpers/run-git.ts';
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
const WAKE_STEP = 'out=$(';
const WAKE_REST = `${ STOP_LOG }) && [ -n "$out" ] && { printf '%s\\n' "$out"; exit 2; }; exit 0`;
// The plugin with no code of its own that depends on every other plugin.
const BUNDLE = 'yapus';

// The dependencies between the plugins once the division is done; an edge
// is expected while the marketplace lists both its plugins.
const DEPENDENCIES: readonly Dependency[] = [
  ['autonomia', 'contextus'],
  ['contextus', 'memento'],
  ['contextus', 'orchestra'],
];

const REGISTRATIONS: readonly Registration[] = [
  ['autonomia', 'PermissionRequest', '*', '', 'claude/autonomia/afk/door', '60', 'block',
    DOOR_FALLBACK],
  ['autonomia', 'PreToolUse', '*', '', 'claude/autonomia/afk/door', '60', 'block',
    DOOR_FALLBACK],
  ['autonomia', 'SessionStart', 'compact|fork|resume', '', 'claude/autonomia/afk/recall', '30', '',
    ''],
  ['autonomia', 'Stop', '', '', 'claude/autonomia/afk/stop', '3600', '',
    `${ STOP_LOG }${ STOP_FALLBACK }`],
  ['autonomia', 'StopFailure', '', '', 'claude/autonomia/afk/stop', '3600', '', STOP_LOG],
  ['autonomia', 'StopFailure', '', '', 'claude/autonomia/afk/wake', '3700', '', WAKE_REST,
    WAKE_STEP],
  ['autonomia', 'SubagentStop', '^orchestra:diff-reviewer$', '', 'claude/autonomia/afk/verdict',
    '10', '', PASS],
  ['autonomia', 'UserPromptSubmit', '', '', 'claude/autonomia/afk/prompt', '10', '', PASS],
  ['memento', 'PostToolUse', 'Write|Edit', 'Edit(**/.yapus/plans/**)',
    'claude/memento/link', '10', '', ''],
  ['memento', 'PostToolUse', 'Write|Edit', 'Write(**/.yapus/plans/**)',
    'claude/memento/link', '10', '', ''],
  ['memento', 'PostToolUse', '^AskUserQuestion$', '', 'claude/memento/decisions/capture',
    '10', '', PASS],
  ['memento', 'PreToolUse', 'Write|Edit', 'Edit(**/projects/*/memory/**)',
    'claude/memento/gates/memory', '10', '', getGateFallback('claude/memento/gates/memory')],
  ['memento', 'PreToolUse', 'Write|Edit', 'Write(**/projects/*/memory/**)',
    'claude/memento/gates/memory', '10', '', getGateFallback('claude/memento/gates/memory')],
  ['memento', 'SessionStart', 'compact', '', 'claude/memento/recall', '30', '', ''],
  ['memento', 'SessionStart', SESSION, '', 'claude/memento/decisions/start', '30', '', ''],
  ['memento', 'SessionStart', SESSION, '', 'claude/memento/memory/start', '30', '', ''],
  ['memento', 'UserPromptSubmit', '', '', 'claude/memento/remember', '10', '', PASS],
  ['orchestra', 'PostToolUse', 'Agent', '', 'claude/orchestra/end', '10', '', ''],
  ['orchestra', 'PostToolUse', 'SendMessage', '', 'claude/orchestra/resume', '10', '', ''],
  ['orchestra', 'PreToolUse', 'Agent', '', 'claude/orchestra/gates/launch', '10', 'block',
    ''],
  ['orchestra', 'PreToolUse', 'Bash', 'Bash(bash * claude/orchestra/codex/run *)',
    'claude/orchestra/codex/allow', '10', '', ''],
  ['orchestra', 'PreToolUse', 'Bash', 'Bash(bash * claude/orchestra/hybrid/outcome *)',
    'claude/orchestra/codex/allow', '10', '', ''],
  ['orchestra', 'PreToolUse', 'Bash', 'Bash(gh *)', 'claude/orchestra/gates/gh', '10', 'block',
    ''],
  ['orchestra', 'PreToolUse', 'Workflow', '', 'claude/orchestra/hybrid/dive', '10', '', ''],
  ['orchestra', 'PreToolUse', 'Write', '', 'claude/orchestra/gates/research', '10', '',
    getGateFallback('claude/orchestra/gates/research')],
  ['orchestra', 'SessionStart', SESSION, '', 'claude/orchestra/hunt/start', '30', '', ''],
  ['orchestra', 'SessionStart', SESSION, '', 'claude/orchestra/hybrid/start', '30', '', ''],
  ['orchestra', 'SessionStart', SESSION, '', 'claude/orchestra/policy', '30', '', ''],
  ['orchestra', 'SessionStart', SESSION, '', 'claude/orchestra/reread/start', '30', '', ''],
  ['orchestra', 'Stop', '', '', 'claude/orchestra/reread/stop', '15', '',
    ' 2>>"${CLAUDE_PLUGIN_DATA}/reread-errors.log" || exit 0'],
  ['orchestra', 'SubagentStart', '^orchestra:', '', 'claude/orchestra/contract', '10', '', ''],
  ['orchestra', 'SubagentStart', '^orchestra:codex$', '', 'claude/orchestra/codex/start', '10',
    '', ''],
  ['orchestra', 'SubagentStop', '^orchestra:|^fork$', '', 'claude/orchestra/gates/return', '10',
    'block', ''],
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
  ['memento', 'skills', 'organize'],
  ...[
    'bug-hunter', 'builder', 'codex', 'diff-reviewer', 'finisher', 'mcp-operator', 'plan-reviewer',
    'plan-writer', 'reader', 'research-writer', 'runner', 'web-researcher',
  ].map((name) => ['orchestra', 'agents', name] as const),
  ...[
    'agent-limit', 'agent-report', 'bug-hunt', 'hybrid', 'status', 'switch', 'write-plan',
  ].map((name) => ['orchestra', 'skills', name] as const),
  ...['exclude', 'include', 'machine', 'repo', 'upgrade']
    .map((name) => ['ordo', 'skills', name] as const),
];

test('registers each hook command once, in the plugin that owns it', () => {
  assert.deepEqual(BOUNDARIES.registrations, REGISTRATIONS);
});

test('holds each skill, agent and workflow once, in the plugin that owns it', () => {
  assert.deepEqual(BOUNDARIES.components, COMPONENTS);
});

test('gives every listed plugin but yapus its runtime link', () => {
  assert.deepEqual(BOUNDARIES.withoutRuntime, [BUNDLE]);
});

test('declares exactly the dependencies between the plugins present, with no cycle', () => {
  const present = new Set(BOUNDARIES.plugins);
  const expected = DEPENDENCIES.filter((edge) => edge.every((plugin) => present.has(plugin)));
  const declared = BOUNDARIES.dependencies.filter(([plugin]) => plugin !== BUNDLE);

  assert.deepEqual([declared, BOUNDARIES.cycle], [expected, []]);
});

test('makes yapus depend on every other plugin the marketplace lists', () => {
  const declared = BOUNDARIES.dependencies
    .filter(([plugin]) => plugin === BUNDLE)
    .map(([, dependency]) => dependency);
  const others = BOUNDARIES.plugins.filter((plugin) => plugin !== BUNDLE);

  assert.deepEqual(declared.toSorted(), others.toSorted());
});

test('holds the yapus plugin\'s directory to its manifest alone', () => {
  const tracked = runGit(['ls-files', '--', `plugins/${ BUNDLE }`], ROOT);

  assert.equal(tracked, 'plugins/yapus/.claude-plugin/plugin.json\n');
});

function getGateFallback(program: string): string {
  const gate = program.slice(program.lastIndexOf('/') + 1);

  return ` 2>>"\${CLAUDE_PLUGIN_DATA}/${ gate }-gate-errors.log"`
    + ` || bash "\${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" ${ program } 2>/dev/null${ PASS }`;
}
