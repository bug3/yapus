import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const PLUGIN = join(ROOT, 'plugins', 'delegator');
const REMEMBER_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/remember || exit 0';
const MEMORY_GATE_COMMAND = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/gates/memory'
  + ' 2>>"${CLAUDE_PLUGIN_DATA}/memory-gate-errors.log"'
  + ' || bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/gates/memory 2>/dev/null || exit 0';
const RESEARCH_GATE_COMMAND = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/gates/research'
  + ' 2>>"${CLAUDE_PLUGIN_DATA}/research-gate-errors.log"'
  + ' || bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/gates/research 2>/dev/null || exit 0';
const AFK_RECALL_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/afk/recall';
const AFK_PROMPT_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/afk/prompt || exit 0';
const AFK_DOOR_COMMAND = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/afk/door'
  + ' || { [ -e "${CLAUDE_PLUGIN_DATA}/afk-active" ] && exit 2; exit 0; }';
const AFK_STOP_FAILURE_COMMAND = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" '
  + 'claude/delegator/afk/stop 2>>"${CLAUDE_PLUGIN_DATA}/afk-stop-errors.log"';
const AFK_STOP_FALLBACK = '{ [ -e "${CLAUDE_PLUGIN_DATA}/afk-active" ] || exit 0; '
  + 'n=$(cat "${CLAUDE_PLUGIN_DATA}/afk-stop-fallbacks" 2>/dev/null) || n=0; '
  + 'case "$n" in 0 | 1 | 2) ;; *) exit 0 ;; esac; '
  + 'echo $((n + 1)) >"${CLAUDE_PLUGIN_DATA}/afk-stop-fallbacks" || exit 0; '
  + 'printf \'{"decision":"block","reason":"the afk stop hook could not run; its error is in '
  + '%s/afk-stop-errors.log. The run goes on: run the finish check of the run text as your next '
  + 'step and go on with the work."}\\n\' "${CLAUDE_PLUGIN_DATA}"; }';
const AFK_STOP_COMMAND = `${ AFK_STOP_FAILURE_COMMAND } || ${ AFK_STOP_FALLBACK }`;
const AFK_VERDICT_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/afk/verdict || exit 0';
const DECISIONS_START_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/decisions/start';
const DECISIONS_CAPTURE_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/decisions/capture || exit 0';
const SUBPROCESS_TIMEOUT_MS = 10000;
// A deny as a gate prints it, and a stand-in run.sh that prints it.
const DENY_OUTPUT = '{"hookSpecificOutput":{"hookEventName":"PreToolUse",'
  + '"permissionDecision":"deny","permissionDecisionReason":"refused"}}\n';
const DENY_SCRIPT = `printf '%s' '${ DENY_OUTPUT }'\n`;

// A plugin root and its data dir, as Claude Code gives them to a hook command;
// an undefined data dir is left unset.
interface Plugin {
  readonly root: string;
  readonly dataDir: string | undefined;
}
const SH = '/bin/sh';
const ZSH = 'zsh';
const hasZsh = spawnSync(ZSH, ['-c', 'exit 0']).status === 0;

test('registers every delegator hook', () => {
  const hooks: unknown = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));

  assert.deepEqual(hooks, {
    hooks: {
      SessionStart: [
        {
          matcher: 'startup|resume|clear|compact|fork',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/policy',
              timeout: 30,
            },
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/memory/start',
              timeout: 30,
            },
            {
              type: 'command',
              command: DECISIONS_START_COMMAND,
              timeout: 30,
            },
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/hunt/start',
              timeout: 30,
            },
          ],
        },
        {
          matcher: 'compact',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/recall',
              timeout: 30,
            },
            {
              type: 'command',
              command: AFK_RECALL_COMMAND,
              timeout: 30,
            },
          ],
        },
      ],
      UserPromptSubmit: [
        {
          hooks: [
            {
              type: 'command',
              command: REMEMBER_COMMAND,
              timeout: 10,
            },
            {
              type: 'command',
              command: AFK_PROMPT_COMMAND,
              timeout: 10,
            },
          ],
        },
      ],
      PreToolUse: [
        {
          matcher: 'Agent',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/gates/launch',
              timeout: 10,
              onFailure: 'block',
            },
          ],
        },
        {
          matcher: 'Bash',
          hooks: [
            {
              type: 'command',
              if: 'Bash(gh *)',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/gates/gh',
              timeout: 10,
              onFailure: 'block',
            },
          ],
        },
        // A path rule names one tool, so each tool has its handler; with no
        // onFailure a handler that times out lets the write through.
        {
          matcher: 'Write|Edit',
          hooks: [
            {
              type: 'command',
              if: 'Write(**/projects/*/memory/**)',
              command: MEMORY_GATE_COMMAND,
              timeout: 10,
            },
            {
              type: 'command',
              if: 'Edit(**/projects/*/memory/**)',
              command: MEMORY_GATE_COMMAND,
              timeout: 10,
            },
          ],
        },
        // Every Write, since the gate judges the agent type and not the
        // path; with no onFailure a handler that times out lets it through.
        {
          matcher: 'Write',
          hooks: [
            {
              type: 'command',
              command: RESEARCH_GATE_COMMAND,
              timeout: 10,
            },
          ],
        },
        // Every tool, a subagent's calls included; a door that fails or times
        // out blocks the call while a run is active instead of prompting.
        {
          matcher: '*',
          hooks: [
            {
              type: 'command',
              command: AFK_DOOR_COMMAND,
              timeout: 60,
              onFailure: 'block',
            },
          ],
        },
      ],
      PermissionRequest: [
        {
          matcher: '*',
          hooks: [
            {
              type: 'command',
              command: AFK_DOOR_COMMAND,
              timeout: 60,
              onFailure: 'block',
            },
          ],
        },
      ],
      PostToolUse: [
        {
          matcher: 'Agent',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/end',
              timeout: 10,
            },
          ],
        },
        {
          matcher: 'SendMessage',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/resume',
              timeout: 10,
            },
          ],
        },
        // No one path rule names both tools, so each tool has its handler.
        {
          matcher: 'Write|Edit',
          hooks: [
            {
              type: 'command',
              if: 'Write(**/.yapus/plans/**)',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/link',
              timeout: 10,
            },
            {
              type: 'command',
              if: 'Edit(**/.yapus/plans/**)',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/link',
              timeout: 10,
            },
          ],
        },
        // PostToolUse alone: a box answered with "chat about this" or Esc
        // fires no hook, so PostToolUseFailure would carry no answer.
        {
          matcher: '^AskUserQuestion$',
          hooks: [
            {
              type: 'command',
              command: DECISIONS_CAPTURE_COMMAND,
              timeout: 10,
            },
          ],
        },
      ],
      SubagentStart: [
        {
          matcher: '^delegator:',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/delegator/contract',
              timeout: 10,
            },
          ],
        },
      ],
      SubagentStop: [
        {
          matcher: '^delegator:|^fork$',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/gates/return',
              timeout: 10,
              onFailure: 'block',
            },
          ],
        },
        {
          matcher: '^delegator:diff-reviewer$',
          hooks: [
            {
              type: 'command',
              command: AFK_VERDICT_COMMAND,
              timeout: 10,
            },
          ],
        },
      ],
      // The finish check's items take at most 1800 s in all, within 3600.
      Stop: [
        {
          hooks: [
            {
              type: 'command',
              command: AFK_STOP_COMMAND,
              timeout: 3600,
            },
          ],
        },
      ],
      StopFailure: [
        {
          hooks: [
            {
              type: 'command',
              command: AFK_STOP_FAILURE_COMMAND,
              timeout: 3600,
            },
          ],
        },
      ],
    },
  });
});

// Exit 2 at UserPromptSubmit blocks the prompt, so the registered command
// (pinned above) lets the prompt through even when run.sh itself fails.
test('exits 0 from the remember command when run.sh exits 2', (t) => {
  const pluginRoot = makeTempDir(t);

  mkdirSync(join(pluginRoot, 'runtime'));
  writeFileSync(join(pluginRoot, 'runtime', 'run.sh'), 'exit 2\n');

  const commandRun = spawnSync('/bin/sh', ['-c', REMEMBER_COMMAND], {
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: pluginRoot },
    input: '',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.equal(commandRun.status, 0);
});

// Exit 2 at PreToolUse blocks the write, so the registered command (pinned
// above) lets the write through when the gate or run.sh itself fails.
test('exits 0 with no output from the memory gate command when run.sh exits 2', (t) => {
  const commandRun = runRegistered(MEMORY_GATE_COMMAND, makeFailingPlugin(t, makeTempDir(t)));

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, '');
});

test('exits 0 with no output from the research gate command when run.sh exits 2', (t) => {
  const commandRun = runRegistered(RESEARCH_GATE_COMMAND, makeFailingPlugin(t, makeTempDir(t)));

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, '');
});

// A gate denies with JSON at exit 0, so the registered command runs the gate
// again without its error log when the log cannot be opened.
for (const [gate, command] of [
  ['memory', MEMORY_GATE_COMMAND],
  ['research', RESEARCH_GATE_COMMAND],
] as const) {
  test(`passes the deny of the ${ gate } gate command under sh with a missing data dir`, (t) => {
    const plugin = makeFailingPlugin(t, join(makeTempDir(t), 'missing'), DENY_SCRIPT);
    const commandRun = runRegistered(command, plugin, SH);

    assert.equal(commandRun.status, 0);
    assert.equal(commandRun.stdout, DENY_OUTPUT);
  });

  test(`passes the deny of the ${ gate } gate command under sh with no data dir set`, (t) => {
    const commandRun = runRegistered(command, makeFailingPlugin(t, undefined, DENY_SCRIPT), SH);

    assert.equal(commandRun.status, 0);
    assert.equal(commandRun.stdout, DENY_OUTPUT);
  });

  test(`logs the stderr of run.sh once from the ${ gate } gate command under sh`, (t) => {
    const dataDir = makeTempDir(t);
    const plugin = makeFailingPlugin(t, dataDir, 'echo "gate failed" >&2\nexit 2\n');
    const commandRun = runRegistered(command, plugin, SH);

    assert.equal(commandRun.status, 0);
    assert.equal(commandRun.stdout, '');
    assert.equal(
      readFileSync(join(dataDir, `${ gate }-gate-errors.log`), 'utf8'),
      'gate failed\n',
    );
  });
}

// The afk prompt hook blocks with JSON at exit 0, so a failure of run.sh
// never keeps a prompt from the person.
test('exits 0 from the afk prompt command when run.sh exits 2', (t) => {
  const commandRun = runRegistered(AFK_PROMPT_COMMAND, makeFailingPlugin(t, makeTempDir(t)));

  assert.equal(commandRun.status, 0);
});

// While a run is active on the machine a broken door blocks the call, never
// letting it through to a prompt or an allow.
test('exits 2 from the afk door command when run.sh exits 2 during a run', (t) => {
  const dataDir = makeTempDir(t);

  writeFileSync(join(dataDir, 'afk-active'), '');

  const commandRun = runRegistered(AFK_DOOR_COMMAND, makeFailingPlugin(t, dataDir));

  assert.equal(commandRun.status, 2);
});

test('exits 0 with no output from the afk door command when run.sh exits 2 with no run', (t) => {
  const commandRun = runRegistered(AFK_DOOR_COMMAND, makeFailingPlugin(t, makeTempDir(t)));

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, '');
});

// A capture that exits 2, which only a defect of the program does, never
// blocks or answers the box's call; its cause stays on stderr.
test('exits 0 from the decisions capture command when run.sh exits 2', (t) => {
  const plugin = makeFailingPlugin(t, makeTempDir(t), 'echo "capture failed" >&2\nexit 2\n');
  const commandRun = runRegistered(DECISIONS_CAPTURE_COMMAND, plugin);

  assert.deepEqual(
    [commandRun.status, commandRun.stdout, commandRun.stderr],
    [0, '', 'capture failed\n'],
  );
});

// Exit 2 at SubagentStop sends the reviewer back to work.
test('exits 0 from the afk verdict command when run.sh exits 2', (t) => {
  const commandRun = runRegistered(AFK_VERDICT_COMMAND, makeFailingPlugin(t, makeTempDir(t)));

  assert.equal(commandRun.status, 0);
});

test('blocks naming the error log from the afk stop command when run.sh fails in a run', (t) => {
  const dataDir = makeTempDir(t);

  writeFileSync(join(dataDir, 'afk-active'), '');

  const commandRun = runRegistered(AFK_STOP_COMMAND, makeFailingPlugin(t, dataDir));

  assert.equal(commandRun.status, 0);
  assert.deepEqual(JSON.parse(commandRun.stdout), getFallbackBlock(dataDir));
});

// A broken install ends the turn after three blocks instead of looping
// without a deadline check.
test('passes the fourth stop in a row from the afk stop command when run.sh fails', (t) => {
  const dataDir = makeTempDir(t);
  const plugin = makeFailingPlugin(t, dataDir);

  writeFileSync(join(dataDir, 'afk-active'), '');

  const first = runRegistered(AFK_STOP_COMMAND, plugin);
  const second = runRegistered(AFK_STOP_COMMAND, plugin);
  const third = runRegistered(AFK_STOP_COMMAND, plugin);
  const fourth = runRegistered(AFK_STOP_COMMAND, plugin);

  assert.deepEqual(
    [JSON.parse(first.stdout), JSON.parse(second.stdout), JSON.parse(third.stdout)],
    [getFallbackBlock(dataDir), getFallbackBlock(dataDir), getFallbackBlock(dataDir)],
  );
  assert.equal(fourth.status, 0);
  assert.equal(fourth.stdout, '');
});

test('passes with no output from the afk stop command when run.sh fails with no run', (t) => {
  const commandRun = runRegistered(AFK_STOP_COMMAND, makeFailingPlugin(t, makeTempDir(t)));

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, '');
});

test('passes from the afk stop command when its fallback count holds no number', (t) => {
  const dataDir = makeTempDir(t);

  writeFileSync(join(dataDir, 'afk-active'), '');
  writeFileSync(join(dataDir, 'afk-stop-fallbacks'), 'x\n');

  const commandRun = runRegistered(AFK_STOP_COMMAND, makeFailingPlugin(t, dataDir));

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, '');
});

test('appends the stderr of run.sh to the error log from the afk stop command', (t) => {
  const dataDir = makeTempDir(t);
  const plugin = makeFailingPlugin(t, dataDir, 'echo "hook failed" >&2\nexit 2\n');

  runRegistered(AFK_STOP_COMMAND, plugin);

  assert.equal(readFileSync(join(dataDir, 'afk-stop-errors.log'), 'utf8'), 'hook failed\n');
});

// Claude Code 2.1.332's hook schema runs a command hook under bash, which it
// reads as the person's $SHELL (bash, zsh or sh). The afk commands with a
// fallback run under zsh too, where it is installed, and every afk command
// runs under sh.
test('exits 0 from the afk prompt command under zsh when run.sh exits 2', {
  skip: !hasZsh,
}, (t) => {
  const commandRun = runRegistered(AFK_PROMPT_COMMAND, makeFailingPlugin(t, makeTempDir(t)), ZSH);

  assert.equal(commandRun.status, 0);
});

test('exits 0 from the decisions capture command under zsh when run.sh exits 2', {
  skip: !hasZsh,
}, (t) => {
  const commandRun = runRegistered(
    DECISIONS_CAPTURE_COMMAND,
    makeFailingPlugin(t, makeTempDir(t)),
    ZSH,
  );

  assert.equal(commandRun.status, 0);
});

test('exits 0 from the afk verdict command under zsh when run.sh exits 2', {
  skip: !hasZsh,
}, (t) => {
  const commandRun = runRegistered(AFK_VERDICT_COMMAND, makeFailingPlugin(t, makeTempDir(t)), ZSH);

  assert.equal(commandRun.status, 0);
});

test('exits 2 from the afk door command under zsh when run.sh exits 2 during a run', {
  skip: !hasZsh,
}, (t) => {
  const dataDir = makeTempDir(t);

  writeFileSync(join(dataDir, 'afk-active'), '');

  const commandRun = runRegistered(AFK_DOOR_COMMAND, makeFailingPlugin(t, dataDir), ZSH);

  assert.equal(commandRun.status, 2);
});

test('passes the fourth stop in a row from the afk stop command under zsh', {
  skip: !hasZsh,
}, (t) => {
  const dataDir = makeTempDir(t);
  const plugin = makeFailingPlugin(t, dataDir);

  writeFileSync(join(dataDir, 'afk-active'), '');

  const first = runRegistered(AFK_STOP_COMMAND, plugin, ZSH);
  const second = runRegistered(AFK_STOP_COMMAND, plugin, ZSH);
  const third = runRegistered(AFK_STOP_COMMAND, plugin, ZSH);
  const fourth = runRegistered(AFK_STOP_COMMAND, plugin, ZSH);

  assert.deepEqual(
    [JSON.parse(first.stdout), JSON.parse(second.stdout), JSON.parse(third.stdout)],
    [getFallbackBlock(dataDir), getFallbackBlock(dataDir), getFallbackBlock(dataDir)],
  );
  assert.equal(fourth.status, 0);
  assert.equal(fourth.stdout, '');
});

test('passes from the afk stop command under zsh when its fallback count holds no number', {
  skip: !hasZsh,
}, (t) => {
  const dataDir = makeTempDir(t);

  writeFileSync(join(dataDir, 'afk-active'), '');
  writeFileSync(join(dataDir, 'afk-stop-fallbacks'), 'x\n');

  const commandRun = runRegistered(AFK_STOP_COMMAND, makeFailingPlugin(t, dataDir), ZSH);

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, '');
});

// A failure of the afk recall hook shows the person its error at
// SessionStart, which it cannot stop.
test('runs run.sh and exits 2 from the afk recall command under sh when run.sh exits 2', (t) => {
  const plugin = makeFailingPlugin(t, makeTempDir(t), 'echo ran\nexit 2\n');
  const commandRun = runRegistered(AFK_RECALL_COMMAND, plugin, SH);

  assert.equal(commandRun.stdout, 'ran\n');
  assert.equal(commandRun.status, 2);
});

test('exits 0 from the afk prompt command under sh when run.sh exits 2', (t) => {
  const commandRun = runRegistered(AFK_PROMPT_COMMAND, makeFailingPlugin(t, makeTempDir(t)), SH);

  assert.equal(commandRun.status, 0);
});

test('exits 2 from the afk door command under sh when run.sh exits 2 during a run', (t) => {
  const dataDir = makeTempDir(t);

  writeFileSync(join(dataDir, 'afk-active'), '');

  const commandRun = runRegistered(AFK_DOOR_COMMAND, makeFailingPlugin(t, dataDir), SH);

  assert.equal(commandRun.status, 2);
});

test('exits 0 with no output from the afk door command under sh with no run', (t) => {
  const commandRun = runRegistered(AFK_DOOR_COMMAND, makeFailingPlugin(t, makeTempDir(t)), SH);

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, '');
});

test('exits 0 from the decisions capture command under sh when run.sh exits 2', (t) => {
  const commandRun = runRegistered(
    DECISIONS_CAPTURE_COMMAND,
    makeFailingPlugin(t, makeTempDir(t)),
    SH,
  );

  assert.equal(commandRun.status, 0);
});

test('exits 0 from the afk verdict command under sh when run.sh exits 2', (t) => {
  const commandRun = runRegistered(AFK_VERDICT_COMMAND, makeFailingPlugin(t, makeTempDir(t)), SH);

  assert.equal(commandRun.status, 0);
});

test('passes the fourth stop in a row from the afk stop command under sh', (t) => {
  const dataDir = makeTempDir(t);
  const plugin = makeFailingPlugin(t, dataDir);

  writeFileSync(join(dataDir, 'afk-active'), '');

  const first = runRegistered(AFK_STOP_COMMAND, plugin, SH);
  const second = runRegistered(AFK_STOP_COMMAND, plugin, SH);
  const third = runRegistered(AFK_STOP_COMMAND, plugin, SH);
  const fourth = runRegistered(AFK_STOP_COMMAND, plugin, SH);

  assert.deepEqual(
    [JSON.parse(first.stdout), JSON.parse(second.stdout), JSON.parse(third.stdout)],
    [getFallbackBlock(dataDir), getFallbackBlock(dataDir), getFallbackBlock(dataDir)],
  );
  assert.equal(fourth.status, 0);
  assert.equal(fourth.stdout, '');
});

test('passes with no output from the afk stop command under sh with no run', (t) => {
  const commandRun = runRegistered(AFK_STOP_COMMAND, makeFailingPlugin(t, makeTempDir(t)), SH);

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, '');
});

test('passes from the afk stop command under sh when its fallback count holds no number', (t) => {
  const dataDir = makeTempDir(t);

  writeFileSync(join(dataDir, 'afk-active'), '');
  writeFileSync(join(dataDir, 'afk-stop-fallbacks'), 'x\n');

  const commandRun = runRegistered(AFK_STOP_COMMAND, makeFailingPlugin(t, dataDir), SH);

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, '');
});

test('appends the stderr of run.sh to the log from the afk stop failure command under sh', (t) => {
  const dataDir = makeTempDir(t);
  const plugin = makeFailingPlugin(t, dataDir, 'echo "hook failed" >&2\nexit 2\n');

  runRegistered(AFK_STOP_FAILURE_COMMAND, plugin, SH);

  assert.equal(readFileSync(join(dataDir, 'afk-stop-errors.log'), 'utf8'), 'hook failed\n');
});

// An install copies only the plugin directory and copies a link to elsewhere
// in the repository as content, so the hooks reach the plugin through this.
test('links the plugin runtime to the repository hooks', () => {
  assert.equal(realpathSync(join(PLUGIN, 'runtime')), realpathSync(join(ROOT, 'hooks')));
});

// A plugin whose runtime/run.sh is the given script, by default one that
// fails at once, with the data dir given.
function makeFailingPlugin(
  t: TestContext,
  dataDir: string | undefined,
  script = 'exit 2\n',
): Plugin {
  const root = makeTempDir(t);

  mkdirSync(join(root, 'runtime'));
  writeFileSync(join(root, 'runtime', 'run.sh'), script);

  return { root, dataDir };
}

// The block the afk stop command's fallback prints, as the model reads it.
function getFallbackBlock(dataDir: string): { decision: string; reason: string } {
  return {
    decision: 'block',
    reason: `the afk stop hook could not run; its error is in ${ dataDir }/afk-stop-errors.log. `
      + 'The run goes on: run the finish check of the run text as your next step and go on with '
      + 'the work.',
  };
}

// A registered command run under the shell named, bash unless a test names
// another, with the plugin's root and data dir.
function runRegistered(command: string, plugin: Plugin, shell = 'bash'): SpawnSyncReturns<string> {
  return spawnSync(shell, ['-c', command], {
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: plugin.root, CLAUDE_PLUGIN_DATA: plugin.dataDir },
    input: '',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
