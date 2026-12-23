import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { spawnWithInput } from '../../../../hooks/shared/spawn/spawn-with-input.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const PLUGIN = join(ROOT, 'plugins', 'memento');
const REMEMBER_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/memento/remember || exit 0';
const MEMORY_GATE_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/memento/gates/memory'
  + ' 2>>"${CLAUDE_PLUGIN_DATA}/memory-gate-errors.log"'
  + ' || bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/memento/gates/memory'
  + ' 2>/dev/null || exit 0';
const DECISIONS_START_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/memento/decisions/start';
const DECISIONS_CAPTURE_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/memento/decisions/capture || exit 0';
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

test('registers every memento hook', () => {
  const hooks: unknown = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));

  assert.deepEqual(hooks, {
    hooks: {
      SessionStart: [
        {
          matcher: 'startup|resume|clear|compact|fork',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/memento/memory/start',
              timeout: 30,
            },
            {
              type: 'command',
              command: DECISIONS_START_COMMAND,
              timeout: 30,
            },
          ],
        },
        {
          matcher: 'compact',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/memento/recall',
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
          ],
        },
      ],
      PreToolUse: [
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
      ],
      PostToolUse: [
        // No one path rule names both tools, so each tool has its handler.
        {
          matcher: 'Write|Edit',
          hooks: [
            {
              type: 'command',
              if: 'Write(**/.yapus/plans/**)',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/memento/link',
              timeout: 10,
            },
            {
              type: 'command',
              if: 'Edit(**/.yapus/plans/**)',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/memento/link',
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
    },
  });
});

// Exit 2 at UserPromptSubmit blocks the prompt, so the registered command
// (pinned above) lets the prompt through even when run.sh itself fails.
test('exits 0 from the remember command when run.sh exits 2', (t) => {
  const pluginRoot = makeTempDir(t);

  mkdirSync(join(pluginRoot, 'runtime'));
  writeFileSync(join(pluginRoot, 'runtime', 'run.sh'), 'exit 2\n');

  const commandRun = spawnWithInput('/bin/sh', ['-c', REMEMBER_COMMAND], {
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

// A gate denies with JSON at exit 0, so the registered command runs the gate
// again without its error log when the log cannot be opened.
test('passes the deny of the memory gate command under sh with a missing data dir', (t) => {
  const plugin = makeFailingPlugin(t, join(makeTempDir(t), 'missing'), DENY_SCRIPT);
  const commandRun = runRegistered(MEMORY_GATE_COMMAND, plugin, SH);

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, DENY_OUTPUT);
});

test('passes the deny of the memory gate command under sh with no data dir set', (t) => {
  const plugin = makeFailingPlugin(t, undefined, DENY_SCRIPT);
  const commandRun = runRegistered(MEMORY_GATE_COMMAND, plugin, SH);

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, DENY_OUTPUT);
});

test('logs the stderr of run.sh once from the memory gate command under sh', (t) => {
  const dataDir = makeTempDir(t);
  const plugin = makeFailingPlugin(t, dataDir, 'echo "gate failed" >&2\nexit 2\n');
  const commandRun = runRegistered(MEMORY_GATE_COMMAND, plugin, SH);

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, '');
  assert.equal(readFileSync(join(dataDir, 'memory-gate-errors.log'), 'utf8'), 'gate failed\n');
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

// Claude Code 2.1.332's hook schema runs a command hook under bash, which it
// reads as the person's $SHELL (bash, zsh or sh), so the capture runs under
// zsh too, where it is installed, and under sh.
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

test('exits 0 from the decisions capture command under sh when run.sh exits 2', (t) => {
  const commandRun = runRegistered(
    DECISIONS_CAPTURE_COMMAND,
    makeFailingPlugin(t, makeTempDir(t)),
    SH,
  );

  assert.equal(commandRun.status, 0);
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

// A registered command run under the shell named, bash unless a test names
// another, with the plugin's root and data dir.
function runRegistered(command: string, plugin: Plugin, shell = 'bash'): SpawnSyncReturns<string> {
  return spawnWithInput(shell, ['-c', command], {
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: plugin.root, CLAUDE_PLUGIN_DATA: plugin.dataDir },
    input: '',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
