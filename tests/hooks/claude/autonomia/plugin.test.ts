import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { spawnWithInput } from '../../../../hooks/shared/spawn/spawn-with-input.ts';
import { writeRunState } from '../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { RUN_SESSION } from '../../../../hooks/claude/shared/afk/state/read-run-link.ts';
import type { RunState } from '../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import { getSettingPath } from '../../../../hooks/shared/settings/resolve-setting.ts';
import {
  getEnvWithoutCompileCache,
} from '../../../helpers/compile-cache/get-env-without-compile-cache.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { machinePaths } from '../../../helpers/store/machine-paths.ts';
import { makeStepRuntime } from '../../../helpers/step-runtime/make-step-runtime.ts';
import { getRunState } from '../shared/afk/helpers/make-afk-run.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const PLUGIN = join(ROOT, 'plugins', 'autonomia');
const HOOKS = join(ROOT, 'hooks');
const RUN = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh"';
const AFK_RECALL_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/autonomia/afk/recall';
const PROMPT_PROGRAM = 'claude/autonomia/afk/prompt';
const AFK_PROMPT_COMMAND = `${ RUN } ${ PROMPT_PROGRAM } || exit 0`;
const DOOR_PROGRAM = 'claude/autonomia/afk/door';
const DOOR_FALLBACK = ' || { [ -e "${CLAUDE_PLUGIN_DATA}/afk-active" ] && exit 2; exit 0; }';
const AFK_DOOR_COMMAND = `${ RUN } ${ DOOR_PROGRAM }${ DOOR_FALLBACK }`;
// The door's and the prompt's shell step, which run.sh reads before Node.
const STEP_FILE = 'shell-step.sh';
const AFK_STOP_FAILURE_COMMAND = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" '
  + 'claude/autonomia/afk/stop 2>>"${CLAUDE_PLUGIN_DATA}/afk-stop-errors.log"';
const AFK_STOP_FALLBACK = '{ [ -e "${CLAUDE_PLUGIN_DATA}/afk-active" ] || exit 0; '
  + 'n=$(cat "${CLAUDE_PLUGIN_DATA}/afk-stop-fallbacks" 2>/dev/null) || n=0; '
  + 'case "$n" in 0 | 1 | 2) ;; *) exit 0 ;; esac; '
  + 'echo $((n + 1)) >"${CLAUDE_PLUGIN_DATA}/afk-stop-fallbacks" || exit 0; '
  + 'printf \'{"decision":"block","reason":"the afk stop hook could not run; its error is in '
  + '%s/afk-stop-errors.log. The run goes on: run the finish check of the run text as your next '
  + 'step and go on with the work."}\\n\' "${CLAUDE_PLUGIN_DATA}"; }';
const AFK_STOP_COMMAND = `${ AFK_STOP_FAILURE_COMMAND } || ${ AFK_STOP_FALLBACK }`;
const AFK_VERDICT_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/autonomia/afk/verdict || exit 0';
// The wake's text on stdout becomes the exit 2 that wakes the session; no
// text, or any failure of run.sh, exits 0.
const AFK_WAKE_COMMAND = 'out=$(bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" '
  + 'claude/autonomia/afk/wake 2>>"${CLAUDE_PLUGIN_DATA}/afk-stop-errors.log") '
  + '&& [ -n "$out" ] && { printf \'%s\\n\' "$out"; exit 2; }; exit 0';
const WAKE_LINE = 'afk wake: the run goes on.';
const SUBPROCESS_TIMEOUT_MS = 10000;
// Room for what a command traces of a call past the limit of arguments.
const MAX_BUFFER_BYTES = 8 * 1024 * 1024;
// Text of a call that no trace may hold.
const PRIVATE_TEXT = 'a private line of the call';
// The shell options under which a shell traces or exports each assignment.
const PAYLOAD_OPTIONS = ['xtrace', 'allexport'] as const;

// A plugin root and its data dir, as Claude Code gives them to a hook command;
// an undefined data dir is left unset.
interface Plugin {
  readonly root: string;
  readonly dataDir: string | undefined;
}
const SH = '/bin/sh';
const ZSH = 'zsh';
const hasZsh = spawnSync(ZSH, ['-c', 'exit 0']).status === 0;
const BASH = spawnSync('/bin/sh', ['-c', 'command -v bash'], { encoding: 'utf8' }).stdout.trim();
// A process of root reads and searches every file and directory, so the
// states of a file it cannot read do not arise.
const isRoot = process.getuid?.() === 0;
const SESSION = 'session-1';
const OTHER_SESSION = 'session-2';
const STARTED = new Date().toISOString();
const DOOR_EVENTS = ['PreToolUse', 'PermissionRequest'] as const;
// The step's bounds in bytes on the data directory and on the session's run
// state path, and a UTF-8 locale, in which bash's ${#} counts a character of
// two bytes as one.
const DATA_DIR_BYTES = 236;
const RUN_STATE_BYTES = 240;
const UTF8_LOCALE = 'C.UTF-8';

// The directories of a machine with autonomia installed under one temporary
// root: the configuration directory, the plugin's data directory in it, the
// state directory of its origin and the sessions directory there.
interface Fixture {
  readonly root: string;
  // A directory that holds only a link to this Node, put first on PATH.
  readonly bin: string;
  readonly configDirectory: string;
  readonly pluginDataDir: string;
  readonly stateDirectory: string;
  readonly sessions: string;
}

// A state of the machine for an afk command: what it holds, the environment
// it changes from the fixture's, the stdin in place of a call of the
// session, and whether the shell step hands the call to Node.
interface AfkState {
  readonly name: string;
  readonly arrange?: (fixture: Fixture) => void;
  readonly env?: (fixture: Fixture) => NodeJS.ProcessEnv;
  readonly stdin?: string;
  // The session id the stdin names in place of the session's.
  readonly sessionId?: string;
  readonly reachesNode: boolean;
  // Whether a test runs the state with Node too, as one where the shell
  // answers alone always is.
  readonly withNode?: boolean;
  readonly skip?: boolean;
}

// The states of autonomia's state contract that every afk command with the
// shell step meets, each where Node reads the marker, the configuration and
// the session's run state.
const RUN_STATES: readonly AfkState[] = [
  { name: 'no state directory', reachesNode: false },
  {
    name: 'a sessions directory without the session\'s run state',
    arrange: makeSessions,
    reachesNode: false,
  },
  {
    name: 'another session\'s active run',
    arrange: (fixture) => {
      writeState(fixture, OTHER_SESSION);
    },
    reachesNode: false,
  },
  {
    name: 'the configuration directory taken from HOME',
    arrange: makeSessions,
    env: (fixture) => ({ CLAUDE_CONFIG_DIR: '', HOME: fixture.root }),
    reachesNode: false,
  },
  {
    name: 'the session\'s active run with no marker',
    arrange: (fixture) => {
      writeState(fixture, SESSION);
    },
    reachesNode: true,
    withNode: true,
  },
  {
    name: 'a session that goes on with an earlier session\'s active run, with no marker',
    arrange: (fixture) => {
      writeState(fixture, 'earlier');

      const link = getSettingPath(fixture.stateDirectory, RUN_SESSION, SESSION);
      const { runId } = getRunState(join(fixture.root, 'project'), 'earlier', STARTED);

      mkdirSync(dirname(link), { recursive: true });
      writeFileSync(link, JSON.stringify({ session: 'earlier', runId }));
    },
    reachesNode: true,
    withNode: true,
  },
  {
    name: 'the session\'s ended run',
    arrange: (fixture) => {
      writeState(fixture, SESSION, { endedAt: STARTED, endReason: 'off' });
    },
    reachesNode: true,
  },
  {
    name: 'a session\'s run state that is not one',
    arrange: (fixture) => writeSessionFile(fixture, '{\n'),
    reachesNode: true,
  },
  {
    name: 'a session\'s run state that cannot be read',
    arrange: (fixture) => {
      chmodSync(writeSessionFile(fixture, '{}\n'), 0o000);
    },
    reachesNode: true,
    skip: isRoot,
  },
  {
    name: 'the session\'s run state as a link to no file',
    arrange: (fixture) => {
      makeSessions(fixture);
      mkdirSync(join(fixture.sessions, SESSION, 'autonomia'), { recursive: true });
      symlinkSync(
        join(fixture.root, 'absent'),
        join(fixture.sessions, SESSION, 'autonomia', 'afk.json'),
      );
    },
    reachesNode: true,
  },
  {
    name: 'a sessions directory that cannot be searched',
    arrange: (fixture) => {
      makeSessions(fixture);
      chmodSync(fixture.sessions, 0o600);
    },
    reachesNode: true,
    skip: isRoot,
  },
  {
    name: 'a marker naming the state directory of the session\'s active run',
    arrange: (fixture) => {
      writeState(fixture, SESSION);
      writeFileSync(join(fixture.pluginDataDir, 'afk-active'), `${ fixture.stateDirectory }\n`);
    },
    reachesNode: true,
  },
  {
    name: 'an empty marker',
    arrange: (fixture) => {
      writeFileSync(join(fixture.pluginDataDir, 'afk-active'), '');
    },
    reachesNode: true,
  },
  {
    name: 'a marker that is a link to no file',
    arrange: (fixture) => {
      symlinkSync(join(fixture.root, 'absent'), join(fixture.pluginDataDir, 'afk-active'));
    },
    reachesNode: true,
  },
  {
    name: 'a relative configuration directory',
    env: () => ({ CLAUDE_CONFIG_DIR: '.claude' }),
    reachesNode: true,
  },
  {
    name: 'a configuration directory with a .. segment',
    arrange: makeSessions,
    env: (fixture) => ({ CLAUDE_CONFIG_DIR: `${ fixture.root }/x/../.claude` }),
    reachesNode: true,
  },
  {
    name: 'no data directory',
    env: () => ({ CLAUDE_PLUGIN_DATA: undefined }),
    reachesNode: true,
  },
  {
    name: 'a relative data directory',
    env: () => ({ CLAUDE_PLUGIN_DATA: 'autonomia-inline' }),
    reachesNode: true,
  },
  {
    name: 'a data directory named for no plugin',
    env: (fixture) => ({ CLAUDE_PLUGIN_DATA: fixture.root }),
    reachesNode: true,
  },
  {
    name: 'a configuration directory with a name past 255 bytes',
    // 64 characters of four bytes, past 255 bytes: the step hands it on at
    // its bound on the run state's path in bytes.
    env: (fixture) => getHomeEnv(join(fixture.root, '\u{1d431}'.repeat(64))),
    reachesNode: true,
    withNode: true,
  },
  {
    name: 'a run state path past the longest path macOS takes',
    arrange: (fixture) => {
      mkdirSync(getSessions(getLongConfig(fixture)), { recursive: true });
    },
    env: (fixture) => getHomeEnv(getLongConfig(fixture)),
    sessionId: 'a'.repeat(128),
    reachesNode: true,
    withNode: true,
  },
  ...[DATA_DIR_BYTES, DATA_DIR_BYTES + 1].map((bytes): AfkState => ({
    name: `a data directory of ${ String(bytes) } bytes in two-byte characters`,
    arrange: (fixture) => {
      mkdirSync(getWideDataDir(fixture, bytes), { recursive: true });
    },
    env: (fixture) => ({
      CLAUDE_PLUGIN_DATA: getWideDataDir(fixture, bytes),
      LC_ALL: UTF8_LOCALE,
    }),
    reachesNode: bytes > DATA_DIR_BYTES,
    withNode: true,
  })),
  ...[RUN_STATE_BYTES, RUN_STATE_BYTES + 1].map((bytes): AfkState => ({
    name: `a run state path of ${ String(bytes) } bytes in two-byte characters`,
    arrange: (fixture) => {
      mkdirSync(getSessions(getWideConfig(fixture, bytes)), { recursive: true });
    },
    env: (fixture) => ({ ...getHomeEnv(getWideConfig(fixture, bytes)), LC_ALL: UTF8_LOCALE }),
    reachesNode: bytes > RUN_STATE_BYTES,
    withNode: true,
  })),
  { name: 'stdin that is no JSON', stdin: 'x', reachesNode: true },
  {
    name: 'a call whose session id is not its first field',
    stdin: JSON.stringify({
      hook_event_name: 'PreToolUse',
      session_id: SESSION,
      tool_name: 'Read',
    }),
    reachesNode: true,
  },
];

// The states of a prompt that names afk, which Node reads as typed; with no
// project directory an /afk prompt is refused and writes no file.
const PROMPT_STATES: readonly AfkState[] = [
  ...RUN_STATES,
  {
    name: 'an /afk prompt',
    env: () => ({ CLAUDE_PROJECT_DIR: undefined }),
    stdin: getPrompt('/afk off'),
    reachesNode: true,
  },
  {
    name: 'a prompt that names afk after its first word',
    arrange: makeSessions,
    stdin: getPrompt('explain the afk door'),
    reachesNode: true,
  },
];

// A plugin runtime that run.sh cannot run from: what its directory holds and
// what the environment changes.
interface BrokenRuntime {
  readonly name: string;
  readonly arrange?: (runtime: string) => void;
  readonly env?: (t: TestContext) => NodeJS.ProcessEnv;
  readonly skip?: boolean;
}

const BROKEN_RUNTIMES: readonly BrokenRuntime[] = [
  { name: 'no run.sh' },
  {
    name: 'a run.sh that cannot be read',
    arrange: (runtime) => {
      writeFileSync(join(runtime, 'run.sh'), 'exit 0\n', { mode: 0o000 });
    },
    skip: isRoot,
  },
  { name: 'no bash on PATH', env: (t) => ({ PATH: makeTempDir(t) }) },
];

test('registers every autonomia hook', () => {
  const hooks: unknown = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));

  assert.deepEqual(hooks, {
    hooks: {
      SessionStart: [
        {
          matcher: 'compact|fork|resume',
          hooks: [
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
              command: AFK_PROMPT_COMMAND,
              timeout: 10,
            },
          ],
        },
      ],
      PreToolUse: [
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
      SubagentStop: [
        {
          matcher: '^orchestra:diff-reviewer$',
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
            // Past the Stop hook's 3600 s, so the wake's longest delay, 60
            // minutes, ends within it, as M1 measured at 3650 s.
            {
              type: 'command',
              command: AFK_WAKE_COMMAND,
              asyncRewake: true,
              timeout: 3700,
            },
          ],
        },
      ],
    },
  });
});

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

// The wake command under bash, zsh and sh: a run.sh that prints the wake
// text wakes the session with it, and one that prints nothing, fails or is
// missing never does.
test('exits 2 with the wake text from the afk wake command when run.sh prints it', (t) => {
  const plugin = makeFailingPlugin(t, makeTempDir(t), `echo '${ WAKE_LINE }'\nexit 0\n`);
  const commandRun = runRegistered(AFK_WAKE_COMMAND, plugin);

  assert.deepEqual([commandRun.status, commandRun.stdout], [2, `${ WAKE_LINE }\n`]);
});

test('exits 0 with no output from the afk wake command when run.sh prints nothing', (t) => {
  const plugin = makeFailingPlugin(t, makeTempDir(t), 'exit 0\n');
  const commandRun = runRegistered(AFK_WAKE_COMMAND, plugin);

  assert.deepEqual([commandRun.status, commandRun.stdout], [0, '']);
});

test('exits 0 from the afk wake command when run.sh prints and exits 2', (t) => {
  const plugin = makeFailingPlugin(t, makeTempDir(t), `echo '${ WAKE_LINE }'\nexit 2\n`);
  const commandRun = runRegistered(AFK_WAKE_COMMAND, plugin);

  assert.deepEqual([commandRun.status, commandRun.stdout], [0, '']);
});

test('appends the stderr of run.sh to the error log from the afk wake command', (t) => {
  const dataDir = makeTempDir(t);
  const plugin = makeFailingPlugin(t, dataDir, 'echo "hook failed" >&2\nexit 0\n');
  const commandRun = runRegistered(AFK_WAKE_COMMAND, plugin);
  const log = readFileSync(join(dataDir, 'afk-stop-errors.log'), 'utf8');

  assert.deepEqual([commandRun.status, commandRun.stderr, log], [0, '', 'hook failed\n']);
});

test('exits 2 with the wake text from the afk wake command under zsh', {
  skip: !hasZsh,
}, (t) => {
  const plugin = makeFailingPlugin(t, makeTempDir(t), `echo '${ WAKE_LINE }'\nexit 0\n`);
  const commandRun = runRegistered(AFK_WAKE_COMMAND, plugin, ZSH);

  assert.deepEqual([commandRun.status, commandRun.stdout], [2, `${ WAKE_LINE }\n`]);
});

test('exits 0 from the afk wake command under zsh when run.sh exits 2', {
  skip: !hasZsh,
}, (t) => {
  const plugin = makeFailingPlugin(t, makeTempDir(t), `echo '${ WAKE_LINE }'\nexit 2\n`);
  const commandRun = runRegistered(AFK_WAKE_COMMAND, plugin, ZSH);

  assert.deepEqual([commandRun.status, commandRun.stdout], [0, '']);
});

test('exits 2 with the wake text from the afk wake command under sh', (t) => {
  const plugin = makeFailingPlugin(t, makeTempDir(t), `echo '${ WAKE_LINE }'\nexit 0\n`);
  const commandRun = runRegistered(AFK_WAKE_COMMAND, plugin, SH);

  assert.deepEqual([commandRun.status, commandRun.stdout], [2, `${ WAKE_LINE }\n`]);
});

test('exits 0 from the afk wake command under sh when run.sh exits 2', (t) => {
  const plugin = makeFailingPlugin(t, makeTempDir(t), `echo '${ WAKE_LINE }'\nexit 2\n`);
  const commandRun = runRegistered(AFK_WAKE_COMMAND, plugin, SH);

  assert.deepEqual([commandRun.status, commandRun.stdout], [0, '']);
});

testStepCommand({
  hook: 'afk door',
  program: DOOR_PROGRAM,
  command: AFK_DOOR_COMMAND,
  states: RUN_STATES,
  payloads: Object.fromEntries(DOOR_EVENTS.map((event) => [event, getDoorCall(event)])),
});

// A name the step sets keeps the export the environment gave it, so the step
// unsets its names first; else Node would inherit a payload past the exec
// limit, 1 MiB on macOS and 128 KiB a string on Linux, and fail to start.
test('refuses a large call of the active run when the step\'s names are exported', (t) => {
  const record = makeTempDir(t);
  const state: AfkState = {
    name: 'the session\'s active run with no marker',
    arrange: (fixture) => {
      writeState(fixture, SESSION);
    },
    env: () => ({ afk_p: '', afk_i: '', afk_f: '' }),
    reachesNode: true,
  };
  const plan = `"tool_input":{"plan":"${ 'x'.repeat(1200000) }"}`;
  const stdin = getDoorCall('PreToolUse').replace('"tool_input":{}', plan);
  const commandRun = runInState(AFK_DOOR_COMMAND, makeNodePlugin(t, record), {
    state,
    stdin,
    fixture: makeFixture(t),
    record,
  });

  assert.equal(commandRun.answer.stderr, '');
  assert.partialDeepStrictEqual(JSON.parse(commandRun.answer.stdout), {
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' },
  });
});

testStepCommand({
  hook: 'afk prompt',
  program: PROMPT_PROGRAM,
  command: AFK_PROMPT_COMMAND,
  states: PROMPT_STATES,
  payloads: { UserPromptSubmit: getPrompt('run the tests and fix the one that fails') },
});

// An exported SHELLOPTS turns xtrace or allexport on in the hook's shell and
// in run.sh, which turns both off before the step reads stdin, so the call
// reaches no trace, and Node starts with a call past the limit of arguments.
// Both runs trace the same lines but for the plugin root, and both start Node.
for (const [hook, program, command, stdin] of [
  ['afk door', DOOR_PROGRAM, AFK_DOOR_COMMAND, getDoorCall('PreToolUse').replace(
    '"tool_input":{}',
    `"tool_input":{"plan":"${ PRIVATE_TEXT } ${ 'x'.repeat(1200000) }"}`,
  )],
  ['afk prompt', PROMPT_PROGRAM, AFK_PROMPT_COMMAND,
    getPrompt(`${ PRIVATE_TEXT } ${ 'x'.repeat(1200000) }`)],
] as const) {
  for (const option of PAYLOAD_OPTIONS) {
    test(`answers a large ${ hook } call of the active run as Node with ${
      option } exported`, (t) => {
      const record = makeTempDir(t);
      const fixture = makeNodeRecordingFixture(t, record);
      const { withStep, withoutStep } = makeStepRuntime(t, program);
      const state: AfkState = {
        name: 'the session\'s active run with no marker',
        arrange: (activeFixture) => {
          writeState(activeFixture, SESSION);
        },
        env: () => ({ SHELLOPTS: option }),
        reachesNode: true,
      };
      const run = { state, stdin, fixture, record };
      const nodeRun = runInState(command, { root: withoutStep, dataDir: undefined }, run);
      const stepRun = runInState(command, { root: withStep, dataDir: undefined }, run);

      assert.deepEqual(
        { ...stepRun.answer, stderr: stepRun.answer.stderr.replaceAll(withStep, '<root>') },
        { ...nodeRun.answer, stderr: nodeRun.answer.stderr.replaceAll(withoutStep, '<root>') },
      );
      assert.deepEqual([stepRun.handed, nodeRun.handed], ['', '']);
      assert.equal(stepRun.answer.stderr.includes(PRIVATE_TEXT), false);
    });
  }
}

// When cat reads part of stdin and fails outside a run, the command lets the
// call through at exit 0 with the program's line that it cannot read the call.
for (const [hook, command, stdin, message] of [
  ['afk door', AFK_DOOR_COMMAND, getDoorCall('PreToolUse'), 'yapus autonomia afk door: stdin is '
    + 'not a PreToolUse or PermissionRequest call with session_id and tool_name\n'],
  ['afk prompt', AFK_PROMPT_COMMAND, getPrompt('run the tests'),
    'yapus autonomia afk prompt: stdin is not JSON; an /afk prompt would not be read\n'],
] as const) {
  test(`passes the ${ hook } call outside a run when cat reads part of it`, (t) => {
    const record = makeTempDir(t);
    const state: AfkState = {
      name: 'no run',
      arrange: makeSessions,
      env: (noRunFixture) => ({
        PATH: `${ noRunFixture.bin }${ delimiter }${ makeShortCatPath(t) }`,
      }),
      reachesNode: true,
    };
    const { answer, handed } = runInState(command, makeNodePlugin(t, record), {
      state,
      stdin,
      fixture: makeFixture(t),
      record,
    });

    assert.deepEqual(
      [answer.status, answer.stdout, answer.stderr, handed],
      [0, '', message, ''],
    );
  });
}

// The cut at 50 bytes falls after the session id's closing quote, with no run
// state for it, so a step that answered on the part read would exit 0 alone;
// the program gets the bytes after the cut, byte for byte.
for (const [hook, command, stdin] of [
  ['afk door', AFK_DOOR_COMMAND, getDoorCall('PreToolUse')],
  ['afk prompt', AFK_PROMPT_COMMAND, getPrompt('run the tests')],
] as const) {
  test(`hands Node the ${ hook } stdin after the part cat read before it failed`, (t) => {
    const record = makeTempDir(t);
    const state: AfkState = {
      name: 'no run',
      arrange: makeSessions,
      env: (noRunFixture) => ({
        PATH: `${ noRunFixture.bin }${ delimiter }${ makeShortCatPath(t) }`,
      }),
      reachesNode: true,
    };
    const { handed } = runInState(command, makeStandInPlugin(t, record), {
      state,
      stdin,
      fixture: makeFixture(t),
      record,
      compileCache: false,
    });

    assert.equal(handed, stdin.slice(50));
  });
}

test('hands stdin on to Node from the afk step when no cat is on PATH', (t) => {
  const fixture = makeFixture(t);
  const record = makeTempDir(t);
  const plugin = makeStandInPlugin(t, record);
  const stdin = getDoorCall('PreToolUse');
  const state: AfkState = {
    name: 'no run',
    arrange: makeSessions,
    env: () => ({ PATH: makeNoCatPath(t) }),
    reachesNode: true,
  };

  for (const command of [AFK_DOOR_COMMAND, AFK_PROMPT_COMMAND]) {
    const run = { state, stdin, fixture, record, compileCache: false } as const;
    const { handed } = runInState(command, plugin, run);

    assert.equal(handed, stdin, command);
  }
});

// A PATH with no cat: links to bash, to the dirname run.sh finds its own
// directory by, and to node alone.
function makeNoCatPath(t: TestContext): string {
  const bin = makeTempDir(t);

  for (const name of ['bash', 'dirname', 'node']) {
    const found = spawnSync('/bin/sh', ['-c', `command -v ${ name }`], { encoding: 'utf8' });

    if (found.status === 0) {
      symlinkSync(found.stdout.trim(), join(bin, name));
    }
  }

  return bin;
}

test('hands on to Node a stdin whose session id has no closing quote', (t) => {
  const fixture = makeFixture(t);
  const record = makeTempDir(t);
  const plugin = makeStandInPlugin(t, record);
  const stdin = `{"session_id":"${ SESSION }`;
  const state: AfkState = { name: 'no run', arrange: makeSessions, reachesNode: true };

  for (const command of [AFK_DOOR_COMMAND, AFK_PROMPT_COMMAND]) {
    const run = { state, stdin, fixture, record, compileCache: false } as const;
    const { handed } = runInState(command, plugin, run);

    assert.equal(handed, stdin, command);
  }
});

// A PATH whose first cat copies 50 bytes of its stdin and fails, as a short
// read that ends in an error does, then the PATH of the tests. dd reads one
// byte at a time, so the rest of stdin is left to the next reader.
function makeShortCatPath(t: TestContext): string {
  const bin = makeTempDir(t);

  writeFileSync(join(bin, 'cat'), '#!/bin/sh\ndd bs=1 count=50 2>/dev/null\nexit 1\n', {
    mode: 0o755,
  });

  return `${ bin }${ delimiter }${ process.env.PATH ?? '' }`;
}

// When run.sh cannot run, the hook's shell answers in its place: the door and
// the prompt let a call through outside a run, with bash's line on stderr,
// and the door blocks it during a run.
for (const broken of BROKEN_RUNTIMES) {
  for (const [hook, command] of [
    ['afk door', AFK_DOOR_COMMAND],
    ['afk prompt', AFK_PROMPT_COMMAND],
  ] as const) {
    test(`passes the ${ hook } call outside a run with ${ broken.name }`, {
      skip: broken.skip === true,
    }, (t) => {
      const commandRun = runBroken(t, broken, { command, dataDir: makeTempDir(t) });

      assert.deepEqual([commandRun.status, commandRun.stdout], [0, '']);
      assert.match(commandRun.stderr, /^[^\n]*bash: [^\n]+\n$/u);
    });
  }

  test(`exits 0 with no output from the afk wake command with ${ broken.name }`, {
    skip: broken.skip === true,
  }, (t) => {
    const dataDir = makeTempDir(t);
    const commandRun = runBroken(t, broken, { command: AFK_WAKE_COMMAND, dataDir });

    assert.deepEqual([commandRun.status, commandRun.stdout], [0, '']);
  });

  test(`blocks the afk door call during a run with ${ broken.name }`, {
    skip: broken.skip === true,
  }, (t) => {
    const dataDir = makeTempDir(t);

    writeFileSync(join(dataDir, 'afk-active'), '');

    assert.equal(runBroken(t, broken, { command: AFK_DOOR_COMMAND, dataDir }).status, 2);
  });
}

// The prompt reads the door's step, which adds the prompt's own test by
// run.sh's name, so the step's text stands once.
test('links the afk prompt\'s shell step to the afk door\'s', () => {
  assert.equal(readlinkSync(join(HOOKS, PROMPT_PROGRAM, STEP_FILE)), `../door/${ STEP_FILE }`);
});

test('passes shellcheck with no findings on its shell step', () => {
  const shellcheckRun = spawnSync('shellcheck', [join(HOOKS, DOOR_PROGRAM, STEP_FILE)], {
    encoding: 'utf8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([shellcheckRun.status, shellcheckRun.stdout], [0, '']);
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

// A program with the shell step and what its tests need.
interface StepCommand {
  // The hook as a test names it, such as afk door.
  readonly hook: string;
  readonly program: string;
  readonly command: string;
  readonly states: readonly AfkState[];
  // The session's stdin for each event the command is registered for.
  readonly payloads: Readonly<Record<string, string>>;
}

// The shell step answers alone only where Node answers with exit 0, no output
// and no file. Side by side with run.sh without the step, before a stand-in of
// the program that keeps its stdin, the command leaves the same exit, stdout,
// stderr and files in every state, and hands the program the stdin it gets
// without the step, byte for byte, in every state it does not answer, so Node
// answers those as before. With the program, side by side again, in every
// state the shell answers and in the ones a state names, where Node starts
// without the step and, with it, in the states it hands on alone.
function testStepCommand(step: StepCommand): void {
  const [firstPayload = ''] = Object.values(step.payloads);

  for (const state of step.states) {
    const verb = state.reachesNode ? 'leaves to Node as without the step' : 'answers alone';

    test(`${ verb } the ${ step.hook } stdin for ${ state.name }`, {
      skip: state.skip === true,
    }, (t) => {
      const record = makeTempDir(t);
      const run = {
        state,
        stdin: state.stdin ?? `${ getStdin(firstPayload, state) }\n`,
        fixture: makeFixture(t),
        record,
        compileCache: false,
      } as const;
      const hooks = makeStandInHooks(t, record);
      const { withStep, withoutStep } = makeStepRuntime(t, step.program, hooks);
      const nodeRun = runInState(step.command, { root: withoutStep, dataDir: undefined }, run);
      const stepRun = runInState(step.command, { root: withStep, dataDir: undefined }, run);

      assert.deepEqual(stepRun.answer, nodeRun.answer);
      assert.deepEqual(stepRun.handed, state.reachesNode ? nodeRun.handed : undefined);
    });

    const isWithNode = !state.reachesNode || state.withNode === true;

    for (const [event, payload] of isWithNode ? Object.entries(step.payloads) : []) {
      test(`${ verb } the ${ step.hook } ${ event } stdin, as Node, for ${ state.name }`, {
        skip: state.skip === true,
      }, (t) => {
        const record = makeTempDir(t);
        const run = {
          state,
          stdin: state.stdin ?? getStdin(payload, state),
          fixture: makeNodeRecordingFixture(t, record),
          record,
        };
        const { withStep, withoutStep } = makeStepRuntime(t, step.program);
        const nodeRun = runInState(step.command, { root: withoutStep, dataDir: undefined }, run);
        const stepRun = runInState(step.command, { root: withStep, dataDir: undefined }, run);

        assert.deepEqual(stepRun.answer, nodeRun.answer);
        assert.deepEqual(
          [stepRun.handed, nodeRun.handed],
          [state.reachesNode ? '' : undefined, ''],
        );
      });
    }
  }
}

// The session's stdin with the session id the state names.
function getStdin(payload: string, state: AfkState): string {
  return state.sessionId === undefined
    ? payload
    : payload.replace(`"session_id":"${ SESSION }"`, `"session_id":"${ state.sessionId }"`);
}

// A configuration directory of 860 characters under the fixture's root, in
// three names of 200 and a last one of at most 255, so its sessions directory
// can be made and a run state with a session id of 128 characters is past
// 1023 bytes.
function getLongConfig(fixture: Fixture): string {
  const name = 'p'.repeat(200);
  const last = 'p'.repeat(Math.max(1, 860 - fixture.root.length - 4 - 3 * name.length));

  return join(fixture.root, name, name, name, last);
}

// A data directory of the bytes given, a name of two-byte characters under
// the fixture's root and the plugin's directory in it.
function getWideDataDir(fixture: Fixture, bytes: number): string {
  return getWidePath(fixture, bytes, '/autonomia-inline');
}

// A home, a name of two-byte characters under the fixture's root, whose run
// state path for the session has the bytes given.
function getWideConfig(fixture: Fixture, runStateBytes: number): string {
  const runState = `${ getSessions('/') }/${ SESSION }/autonomia/afk.json`;

  return getWidePath(fixture, runStateBytes - Buffer.byteLength(runState), '');
}

// A path of the bytes given: the fixture's root, a name of two-byte
// characters, with one of one byte for an odd count, then the rest given.
function getWidePath(fixture: Fixture, bytes: number, rest: string): string {
  const free = bytes - Buffer.byteLength(`${ fixture.root }/${ rest }`);

  return `${ fixture.root }/${ 'é'.repeat(Math.floor(free / 2)) }${
    'x'.repeat(free % 2) }${ rest }`;
}

// An EnterPlanMode call of the session as Claude Code sends it, its fields in
// Claude Code's order, which the session's active run refuses.
function getDoorCall(event: (typeof DOOR_EVENTS)[number]): string {
  return JSON.stringify({
    session_id: SESSION,
    transcript_path: '/transcripts/session-1.jsonl',
    cwd: '/project',
    permission_mode: 'default',
    hook_event_name: event,
    tool_name: 'EnterPlanMode',
    tool_input: {},
    ...event === 'PreToolUse' ? { tool_use_id: 'toolu_01' } : {},
  });
}

// A prompt of the session as Claude Code sends it, its fields in Claude
// Code's order.
function getPrompt(prompt: string): string {
  return JSON.stringify({
    session_id: SESSION,
    transcript_path: '/transcripts/session-1.jsonl',
    cwd: '/project',
    permission_mode: 'default',
    hook_event_name: 'UserPromptSubmit',
    prompt,
  });
}

function makeFixture(t: TestContext): Fixture {
  const root = makeTempDir(t);
  const bin = makeTempDir(t);
  const configDirectory = join(root, '.claude');
  const stateDirectory = machinePaths({ home: root, configDirectory, origin: 'inline' })
    .claudeState;

  symlinkSync(process.execPath, join(bin, 'node'));

  return {
    root,
    bin,
    configDirectory,
    pluginDataDir: join(configDirectory, 'plugins', 'data', 'autonomia-inline'),
    stateDirectory,
    sessions: join(stateDirectory, 'sessions'),
  };
}

// A fixture whose bin holds a node that writes an empty ran to the record
// directory and runs this Node, so a run tells whether Node started. It turns
// xtrace off first, as run.sh does, so an exported SHELLOPTS traces no line
// of it.
function makeNodeRecordingFixture(t: TestContext, record: string): Fixture {
  const bin = makeTempDir(t);
  const node = `#!/bin/sh\n{ set +x; } 2>/dev/null\n: >"${ record }/ran"\n`
    + `exec "${ process.execPath }" "$@"\n`;

  writeFileSync(join(bin, 'node'), node, { mode: 0o755 });

  return { ...makeFixture(t), bin };
}

// The sessions directory of the inline origin for the home given, with its
// configuration directory .claude in it.
function getSessions(home: string): string {
  return join(
    machinePaths({ home, configDirectory: join(home, '.claude'), origin: 'inline' }).claudeState,
    'sessions',
  );
}

// The environment of the home given, with its configuration directory .claude.
function getHomeEnv(home: string): NodeJS.ProcessEnv {
  return { HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude') };
}

function makeSessions(fixture: Fixture): void {
  mkdirSync(fixture.sessions, { recursive: true });
}

function writeState(fixture: Fixture, sessionId: string, change: Partial<RunState> = {}): void {
  const state = getRunState(join(fixture.root, 'project'), sessionId, STARTED);

  writeRunState(fixture.stateDirectory, sessionId, { ...state, ...change });
}

// Writes the session's run state file as the text given and returns its path.
function writeSessionFile(fixture: Fixture, text: string): string {
  const path = join(fixture.sessions, SESSION, 'autonomia', 'afk.json');

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);

  return path;
}

// A hooks directory of the repository's run.sh and node check beside
// stand-ins of the door and the prompt with their shell steps. A stand-in
// writes the stdin it gets to the record directory's ran and exits 0, as Node
// does outside a run. A temporary program gets no compile cache: no later run
// would read the entries it wrote.
function makeStandInHooks(t: TestContext, record: string): string {
  const hooks = makeTempDir(t);
  const standIn = "import { writeFileSync } from 'node:fs';\n"
    + "import { buffer } from 'node:stream/consumers';\n"
    + `writeFileSync(${ JSON.stringify(join(record, 'ran')) }, await buffer(process.stdin));\n`;

  symlinkSync(join(HOOKS, 'run.sh'), join(hooks, 'run.sh'));
  symlinkSync(join(HOOKS, 'node-check'), join(hooks, 'node-check'));

  for (const program of [DOOR_PROGRAM, PROMPT_PROGRAM]) {
    mkdirSync(join(hooks, program), { recursive: true });
    writeFileSync(join(hooks, program, 'main.ts'), standIn);
    symlinkSync(join(HOOKS, program, STEP_FILE), join(hooks, program, STEP_FILE));
  }

  return hooks;
}

// A plugin whose runtime is the stand-in hooks, with the shell steps.
function makeStandInPlugin(t: TestContext, record: string): Plugin {
  const root = makeTempDir(t);

  symlinkSync(makeStandInHooks(t, record), join(root, 'runtime'));

  return { root, dataDir: undefined };
}

// A plugin whose run.sh records in the record directory that it ran, then
// runs the repository's run.sh.
function makeNodePlugin(t: TestContext, record: string): Plugin {
  const script = `: >"${ record }/ran"\nexec bash "${ join(ROOT, 'hooks', 'run.sh') }" "$@"\n`;

  return makeFailingPlugin(t, undefined, script);
}

// What a command leaves in the state given: its exit, stdout, stderr and the
// files under the fixture's root, and what the plugin's run.sh or its stand-in
// program wrote to the record directory, which is then emptied. The fixture's
// root starts empty but for the plugin's data directory, and its permissions
// are given back after the run.
function runInState(
  command: string,
  plugin: Plugin,
  run: {
    state: AfkState;
    stdin: string;
    fixture: Fixture;
    record: string;
    // false where the program is a temporary stand-in.
    compileCache?: false;
  },
) {
  const { fixture } = run;

  for (const name of readdirSync(fixture.root)) {
    rmSync(join(fixture.root, name), { recursive: true, force: true });
  }

  mkdirSync(fixture.pluginDataDir, { recursive: true });
  run.state.arrange?.(fixture);

  const commandRun = spawnWithInput('bash', ['-c', command], {
    encoding: 'utf8',
    env: {
      ...run.compileCache === false ? getEnvWithoutCompileCache(process.env) : process.env,
      // This Node first, never a version manager's shim that finds its
      // version through the fixture's HOME; every other command from the
      // inherited PATH.
      PATH: `${ fixture.bin }${ delimiter }${ process.env.PATH ?? '' }`,
      CLAUDE_PLUGIN_ROOT: plugin.root,
      CLAUDE_PLUGIN_DATA: fixture.pluginDataDir,
      HOME: fixture.root,
      CLAUDE_CONFIG_DIR: fixture.configDirectory,
      ...run.state.env?.(fixture),
    },
    input: run.stdin,
    maxBuffer: MAX_BUFFER_BYTES,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
  const files = readTree(fixture.root);
  const handedPath = join(run.record, 'ran');
  const handed = existsSync(handedPath) ? readFileSync(handedPath, 'utf8') : undefined;

  unlock(fixture.root);
  rmSync(handedPath, { force: true });

  return {
    answer: {
      status: commandRun.status,
      stdout: commandRun.stdout,
      stderr: commandRun.stderr,
      files,
    },
    handed,
  };
}

// Each path under the directory with its text, its link's target, or what
// it is when it cannot be read.
function readTree(directory: string, prefix = ''): string[][] {
  let names: string[];

  try {
    names = readdirSync(directory).sort();
  } catch {
    return [[prefix, '<unreadable directory>']];
  }

  return names.flatMap((name) => {
    const path = join(directory, name);
    const shown = join(prefix, name);

    try {
      const stat = lstatSync(path);

      if (stat.isSymbolicLink()) {
        return [[shown, `-> ${ readlinkSync(path) }`]];
      }

      return stat.isDirectory()
        ? [[shown, '<directory>'], ...readTree(path, shown)]
        : [[shown, readFileSync(path, 'utf8')]];
    } catch {
      return [[shown, '<unreadable>']];
    }
  });
}

// Gives the owner back reading, writing and searching under the path, so the
// fixture can be read and removed.
function unlock(path: string): void {
  const stat = lstatSync(path);

  if (stat.isSymbolicLink()) {
    return;
  }

  chmodSync(path, stat.isDirectory() ? 0o700 : 0o600);

  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) {
      unlock(join(path, name));
    }
  }
}

// A registered command run by the path of bash with a plugin root whose
// runtime is the broken one, and the data dir given.
function runBroken(
  t: TestContext,
  broken: BrokenRuntime,
  run: { command: string; dataDir: string },
): SpawnSyncReturns<string> {
  const root = makeTempDir(t);

  mkdirSync(join(root, 'runtime'));
  broken.arrange?.(join(root, 'runtime'));

  return spawnWithInput(BASH, ['-c', run.command], {
    encoding: 'utf8',
    env: {
      ...process.env,
      CLAUDE_PLUGIN_ROOT: root,
      CLAUDE_PLUGIN_DATA: run.dataDir,
      ...broken.env?.(t),
    },
    input: '',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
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
