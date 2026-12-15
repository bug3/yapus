import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { runGit } from '../../helpers/run-git.ts';
import {
  CONTRACT_PATH,
  getContext,
} from '../../../hooks/claude/orchestra/contract/get-context.ts';
import {
  type Component,
  type Dependency,
  getPluginBoundaries,
  type Registration,
} from './get-plugin-boundaries.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const BOUNDARIES = getPluginBoundaries(ROOT);
const SESSION = 'startup|resume|clear|compact|fork';
const RUN = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh"';
const DIGITS_LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const AFK_MARKER_ABSENT = '! [ -e "$afk_d/afk-active" ] && ! [ -L "$afk_d/afk-active" ]';
// autonomia's shell step before run.sh, which answers outside a run alone.
const AFK_STEP = '{ set +ax; } 2>/dev/null; '
  + '{ unset -v afk_d afk_c afk_o afk_s afk_k afk_p afk_i afk_f afk_x; '
  + 'afk_d=${CLAUDE_PLUGIN_DATA-}; '
  + 'afk_c=${CLAUDE_CONFIG_DIR:-${HOME:+$HOME/.claude}}; '
  + 'afk_o=${afk_d##*/autonomia-}; afk_s=$afk_c/.yapus/state/$afk_o/sessions; afk_k=1; '
  + 'case $afk_d in /*) ;; *) afk_k= ;; esac; case $afk_c in /*) ;; *) afk_k= ;; esac; '
  + 'case /$afk_d/$afk_c/ in */../*) afk_k= ;; esac; '
  + `case $afk_o in '' | [!${ DIGITS_LETTERS }_]* | *[!${ DIGITS_LETTERS }_-]*) afk_k= ;; esac; `
  + 'if [ -n "$afk_k" ] && [ ${#afk_d} -le 236 ] && [ -d "$afk_d" ] && [ -x "$afk_d" ] '
  + `&& ${ AFK_MARKER_ABSENT } && afk_p=$(cat && echo .); then `
  + 'afk_p=${afk_p%.}; '
  + 'afk_i=${afk_p#\'{"session_id":"\'}; afk_i=${afk_i%%\'"\'*}; '
  + 'afk_f=$afk_s/${afk_i}_afk.json; '
  + 'case $afk_p in \'{"session_id":"\'*\'"\'*) ;; *) afk_k= ;; esac; '
  + `case $afk_i in '' | *[!${ DIGITS_LETTERS }-]*) afk_k= ;; esac; `
  + 'if [ -n "$afk_k" ] && [ ${#afk_i} -le 128 ] && [ ${#afk_f} -le 240 ] '
  + `&& ${ AFK_MARKER_ABSENT }`;
const AFK_STEP_END = '; then for afk_x in "$afk_f" "$afk_s" "${afk_s%/*}" "$afk_c/.yapus/state" '
  + '"$afk_c/.yapus" "$afk_c"; do if [ -e "$afk_x" ] || [ -L "$afk_x" ]; then '
  + '[ "$afk_x" != "$afk_f" ] && [ -d "$afk_x" ] && [ -x "$afk_x" ] && exit 0; break; fi; '
  + 'done; fi; printf \'%s\' "$afk_p" | ';
const DOOR_FALLBACK = ' || { [ -e "${CLAUDE_PLUGIN_DATA}/afk-active" ] && exit 2; exit 0; }';
const DOOR_REST = `; else ${ RUN } claude/autonomia/afk/door; fi; }${ DOOR_FALLBACK }`;
const STOP_LOG = ' 2>>"${CLAUDE_PLUGIN_DATA}/afk-stop-errors.log"';
const STOP_FALLBACK = ' || { [ -e "${CLAUDE_PLUGIN_DATA}/afk-active" ] || exit 0; '
  + 'n=$(cat "${CLAUDE_PLUGIN_DATA}/afk-stop-fallbacks" 2>/dev/null) || n=0; '
  + 'case "$n" in 0 | 1 | 2) ;; *) exit 0 ;; esac; '
  + 'echo $((n + 1)) >"${CLAUDE_PLUGIN_DATA}/afk-stop-fallbacks" || exit 0; '
  + 'printf \'{"decision":"block","reason":"the afk stop hook could not run; its error is in '
  + '%s/afk-stop-errors.log. The run goes on: run the finish check of the run text as your next '
  + 'step and go on with the work."}\\n\' "${CLAUDE_PLUGIN_DATA}"; }';
const PASS = ' || exit 0';
// orchestra's shell step before run.sh, which reads the payload and prints the
// contract as the hook renders it, quoted for the shell.
const CONTRACT_STEP = '{ set +ax; } 2>/dev/null; cat >/dev/null 2>&1 || :; '
  + `printf '%s\\n' '${ getContractJson().replaceAll('\'', '\'\\\'\'') }' || `;
const PROMPT_STEP = `${ AFK_STEP } && case $afk_p in *afk*) false ;; esac${ AFK_STEP_END }`;
const PROMPT_REST = `; else ${ RUN } claude/autonomia/afk/prompt; fi; }${ PASS }`;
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
    DOOR_REST, `${ AFK_STEP }${ AFK_STEP_END }`],
  ['autonomia', 'PreToolUse', '*', '', 'claude/autonomia/afk/door', '60', 'block',
    DOOR_REST, `${ AFK_STEP }${ AFK_STEP_END }`],
  ['autonomia', 'SessionStart', 'compact', '', 'claude/autonomia/afk/recall', '30', '', ''],
  ['autonomia', 'Stop', '', '', 'claude/autonomia/afk/stop', '3600', '',
    `${ STOP_LOG }${ STOP_FALLBACK }`],
  ['autonomia', 'StopFailure', '', '', 'claude/autonomia/afk/stop', '3600', '', STOP_LOG],
  ['autonomia', 'SubagentStop', '^orchestra:diff-reviewer$', '', 'claude/autonomia/afk/verdict',
    '10', '', PASS],
  ['autonomia', 'UserPromptSubmit', '', '', 'claude/autonomia/afk/prompt', '10', '', PROMPT_REST,
    PROMPT_STEP],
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
  ['orchestra', 'PreToolUse', 'Bash', 'Bash(gh *)', 'claude/orchestra/gates/gh', '10', 'block',
    ''],
  ['orchestra', 'PreToolUse', 'Write', '', 'claude/orchestra/gates/research', '10', '',
    `; elif [ $? = 127 ]; then ${ RUN } claude/orchestra/gates/research; else echo 'yapus `
      + 'orchestra research: cannot read the tool call (reading stdin failed); the write is '
      + `blocked' >&3; exit 2; fi; } 3>&2${ getGateFallback('claude/orchestra/gates/research') }`,
    '{ set +ax; } 2>/dev/null; '
    + '{ unset p; if p=$(cat && echo .); then case "${p%.}" in *research-writer* | *\'\\u\'*)'
    + ' ;; \'{\'*) exit 0 ;; esac; printf \'%s\' "${p%.}" | '],
  ['orchestra', 'SessionStart', SESSION, '', 'claude/orchestra/hunt/start', '30', '', ''],
  ['orchestra', 'SessionStart', SESSION, '', 'claude/orchestra/policy', '30', '', ''],
  ['orchestra', 'SubagentStart', '^orchestra:', '', 'claude/orchestra/contract', '10', '', '',
    CONTRACT_STEP],
  ['orchestra', 'SubagentStop', '^orchestra:|^fork$', '', 'claude/orchestra/gates/return', '10',
    'block', ''],
  ['ordo', 'PreToolUse', 'Write|Edit', '', 'claude/dashes', '10', 'block',
    `; else ${ RUN } claude/dashes; fi`,
    '{ set +ax; } 2>/dev/null; unset -v p q; if p=$(cat && echo .); then '
    + 'q=${LC_ALL+.}${LC_ALL-}; LC_ALL=C; '
    + '[ ${#p} -gt 65536 ] || case $p in *\'\\u\'* | '
    + '*\u058a* | *\u05be* | *\u1400* | *\u1806* | *\u2010* | *\u2011* | *\u2012* | *\u2013* | '
    + '*\u2014* | *\u2015* | *\u2e17* | *\u2e1a* | *\u2e3a* | *\u2e3b* | *\u2e40* | *\u2e5d* | '
    + '*\u301c* | *\u3030* | *\u30a0* | *\ufe31* | *\ufe32* | *\ufe58* | *\ufe63* | *\uff0d* | '
    + '*\u{10d6e}* | *\u{10ead}*) ;; *) exit 0 ;; esac; p=${p%.}; '
    + 'case $q in .*) LC_ALL=${q#.} ;; *) unset -v LC_ALL ;; esac; printf \'%s\' "$p" | '],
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
  ['memento', 'skills', 'upgrade'],
  ...[
    'bug-hunter', 'builder', 'diff-reviewer', 'finisher', 'mcp-operator', 'plan-reviewer',
    'plan-writer', 'reader', 'research-writer', 'runner', 'web-researcher',
  ].map((name) => ['orchestra', 'agents', name] as const),
  ...[
    'agent-limit', 'agent-report', 'bug-hunt', 'status', 'switch', 'write-plan',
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

// The SubagentStart output the contract hook writes, without its newline.
function getContractJson(): string {
  const context = getContext(CONTRACT_PATH);

  assert.ok(context.kind === 'output');

  return context.json;
}

function getGateFallback(program: string): string {
  const gate = program.slice(program.lastIndexOf('/') + 1);

  return ` 2>>"\${CLAUDE_PLUGIN_DATA}/${ gate }-gate-errors.log"`
    + ` || bash "\${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" ${ program } 2>/dev/null${ PASS }`;
}
