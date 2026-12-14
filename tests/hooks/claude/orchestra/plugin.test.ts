import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const PLUGIN = join(ROOT, 'plugins', 'orchestra');
const RESEARCH_GATE_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/gates/research'
  + ' 2>>"${CLAUDE_PLUGIN_DATA}/research-gate-errors.log"'
  + ' || bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/gates/research'
  + ' 2>/dev/null || exit 0';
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

test('registers every orchestra hook', () => {
  const hooks: unknown = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));

  assert.deepEqual(hooks, {
    hooks: {
      SessionStart: [
        {
          matcher: 'startup|resume|clear|compact|fork',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/policy',
              timeout: 30,
            },
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/hunt/start',
              timeout: 30,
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
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/gates/launch',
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
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/gates/gh',
              timeout: 10,
              onFailure: 'block',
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
      ],
      PostToolUse: [
        {
          matcher: 'Agent',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/end',
              timeout: 10,
            },
          ],
        },
        {
          matcher: 'SendMessage',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/resume',
              timeout: 10,
            },
          ],
        },
      ],
      SubagentStart: [
        {
          matcher: '^orchestra:',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/contract',
              timeout: 10,
            },
          ],
        },
      ],
      SubagentStop: [
        {
          matcher: '^orchestra:|^fork$',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/gates/return',
              timeout: 10,
              onFailure: 'block',
            },
          ],
        },
      ],
    },
  });
});

// The research writer is orchestra's agent, so orchestra installed alone runs
// the gate that bounds its writes: every PreToolUse command orchestra
// registers for a Write is run on the writer's Write to a project file.
test('refuses the research writer a Write to a project file with orchestra alone', (t) => {
  const root = makeTempDir(t);
  const payload = JSON.stringify({
    agent_id: 'a1',
    agent_type: 'orchestra:research-writer',
    hook_event_name: 'PreToolUse',
    tool_name: 'Write',
    tool_input: { file_path: join(root, 'notes.md'), content: 'text\n' },
  });
  const decisions = readWriteCommands().map((command) => readDecision(spawnSync(
    'bash',
    ['-c', String(command)],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        CLAUDE_PLUGIN_ROOT: PLUGIN,
        CLAUDE_PLUGIN_DATA: makeTempDir(t),
        CLAUDE_PROJECT_DIR: root,
      },
      input: payload,
      timeout: SUBPROCESS_TIMEOUT_MS,
    },
  )));

  assert.deepEqual(decisions, ['deny']);
});

// Exit 2 at PreToolUse blocks the write, so the registered command (pinned
// above) lets the write through when the gate or run.sh itself fails.
test('exits 0 with no output from the research gate command when run.sh exits 2', (t) => {
  const commandRun = runRegistered(RESEARCH_GATE_COMMAND, makeFailingPlugin(t, makeTempDir(t)));

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, '');
});

// A gate denies with JSON at exit 0, so the registered command runs the gate
// again without its error log when the log cannot be opened.
test('passes the deny of the research gate command under sh with a missing data dir', (t) => {
  const plugin = makeFailingPlugin(t, join(makeTempDir(t), 'missing'), DENY_SCRIPT);
  const commandRun = runRegistered(RESEARCH_GATE_COMMAND, plugin, SH);

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, DENY_OUTPUT);
});

test('passes the deny of the research gate command under sh with no data dir set', (t) => {
  const plugin = makeFailingPlugin(t, undefined, DENY_SCRIPT);
  const commandRun = runRegistered(RESEARCH_GATE_COMMAND, plugin, SH);

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, DENY_OUTPUT);
});

test('logs the stderr of run.sh once from the research gate command under sh', (t) => {
  const dataDir = makeTempDir(t);
  const plugin = makeFailingPlugin(t, dataDir, 'echo "gate failed" >&2\nexit 2\n');
  const commandRun = runRegistered(RESEARCH_GATE_COMMAND, plugin, SH);

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, '');
  assert.equal(readFileSync(join(dataDir, 'research-gate-errors.log'), 'utf8'), 'gate failed\n');
});

// An install copies only the plugin directory and copies a link to elsewhere
// in the repository as content, so the hooks reach the plugin through this.
test('links the plugin runtime to the repository hooks', () => {
  assert.equal(realpathSync(join(PLUGIN, 'runtime')), realpathSync(join(ROOT, 'hooks')));
});

// The commands of orchestra's PreToolUse groups whose matcher names Write.
function readWriteCommands(): unknown[] {
  const file: unknown = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));
  const events = isRecord(file) ? file.hooks : undefined;
  const groups = isRecord(events) ? events.PreToolUse : undefined;

  return (Array.isArray(groups) ? groups : []).flatMap((group: unknown) => (
    isRecord(group) && String(group.matcher).split('|').includes('Write')
      && Array.isArray(group.hooks)
      ? group.hooks.map((hook: unknown) => (isRecord(hook) ? hook.command : undefined))
      : []
  ));
}

// The permission decision a PreToolUse command printed, or its exit status
// and stderr when it printed none.
function readDecision(commandRun: SpawnSyncReturns<string>): unknown {
  if (commandRun.stdout === '') {
    return [commandRun.status, commandRun.stderr];
  }

  const output: unknown = JSON.parse(commandRun.stdout);
  const specific = isRecord(output) ? output.hookSpecificOutput : undefined;

  return isRecord(specific) ? specific.permissionDecision : undefined;
}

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
  return spawnSync(shell, ['-c', command], {
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: plugin.root, CLAUDE_PLUGIN_DATA: plugin.dataDir },
    input: '',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
