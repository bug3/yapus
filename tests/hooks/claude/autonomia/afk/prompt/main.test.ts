import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import {
  getPromptPath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import {
  readRunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';
import { makeTempRepo } from '../../../../../helpers/make-temp-repo.ts';
import { makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const SESSION_ID = 's1';
const TYPED = '/afk it\'s "done" when $HOME; echo `x` passes';
const ASK_ROW = {
  n: 1,
  time: '2026-11-30T11:23:04.539Z',
  kind: 'ask',
  items: ['F2'],
  question: 'Is the README sentence ok?',
  reason: 'plan.md:12',
};

// The plugin data directory the hook is given, the state directory it
// resolves to, the project and the configuration directory.
interface Hook {
  readonly pluginDataDir: string;
  readonly dataDir: string;
  readonly projectRoot: string;
  readonly configDir: string;
  readonly home: string;
}

test('exits 0 with no output and writes the /afk prompt as typed', (t) => {
  const hook = makeHook(t);
  const hookRun = runHook(hook, { session_id: SESSION_ID, prompt: TYPED });
  const path = getPromptPath(hook.pluginDataDir, SESSION_ID);
  const file: unknown = JSON.parse(readFileSync(path, 'utf8'));

  assert.ok(isRecord(file));

  const { time, ...rest } = file;

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.deepEqual(rest, {
    prompt: TYPED,
    projectRoot: hook.projectRoot,
    recordDirectory: join(hook.home, '.yapus', 'user-data', 'decisions'),
  });
  assert.match(String(time), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u);
});

test('exits 0 with a block the person reads for a start in plan mode', (t) => {
  const hook = makeHook(t);
  const hookRun = runHook(hook, {
    session_id: SESSION_ID,
    prompt: '/afk finish it',
    permission_mode: 'plan',
  });

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.deepEqual(JSON.parse(hookRun.stdout), {
    decision: 'block',
    reason: 'yapus autonomia afk prompt: /afk does not start in plan mode, where the run would '
      + 'wait on the plan approval; leave plan mode with shift+tab, then type /afk again',
  });
  assert.equal(existsSync(getPromptPath(hook.pluginDataDir, SESSION_ID)), false);
});

test('exits 0 with no output for another prompt', (t) => {
  const hook = makeHook(t);
  const hookRun = runHook(hook, { session_id: SESSION_ID, prompt: 'fix the test' });

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.equal(existsSync(getPromptPath(hook.pluginDataDir, SESSION_ID)), false);
});

test('exits 2 with one line on stderr for stdin it cannot read', (t) => {
  const hookRun = runHookText(makeHook(t), '{');

  assert.deepEqual(
    [hookRun.status, hookRun.stdout, hookRun.stderr],
    [2, '', 'yapus autonomia afk prompt: stdin is not JSON; an /afk prompt would not be read\n'],
  );
});

test('exits 2 naming a data dir that names no plugin and writes no prompt', (t) => {
  const hook = makeHook(t);
  const hookRun = runHook({ ...hook, pluginDataDir: makeTempDir(t) }, {
    session_id: SESSION_ID,
    prompt: TYPED,
  });

  assert.deepEqual([hookRun.status, hookRun.stdout], [2, '']);
  assert.match(
    hookRun.stderr,
    /^yapus autonomia afk prompt: the plugin data directory [^\n]* is not named /u,
  );
  assert.equal(existsSync(getPromptPath(hook.pluginDataDir, SESSION_ID)), false);
});

test('ends the run on /afk off with no git on PATH and a cwd outside a work tree', (t) => {
  const run = makeAfkRun(t);
  const hook = {
    pluginDataDir: run.pluginDataDir,
    dataDir: run.dataDir,
    projectRoot: run.projectRoot,
    configDir: String(run.env.CLAUDE_CONFIG_DIR),
    home: String(run.env.HOME),
  };
  const path = makeNoGitPath(t);
  const payload = { session_id: run.sessionId, prompt: '/afk off', cwd: makeTempDir(t) };
  const hookRun = runWithPath(hook, path, {
    args: ['claude/autonomia/afk/prompt'],
    input: JSON.stringify(payload),
  });

  // The run ends before its report, which needs git and a restore point.
  runWithPath(hook, path, {
    args: ['claude/autonomia/afk/command', run.pluginDataDir, run.sessionId],
    input: '',
  });

  const read = readRunState(run.dataDir, run.sessionId);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.ok(read.kind === 'run');
  assert.equal(read.state.endReason, 'off');
});

test('ends on /afk off the run the marker names under another configuration directory', (t) => {
  const run = makeAfkRun(t);
  const hook = {
    pluginDataDir: run.pluginDataDir,
    dataDir: run.dataDir,
    projectRoot: run.projectRoot,
    configDir: join(makeTempDir(t), '.claude'),
    home: String(run.env.HOME),
  };
  const path = makeNoGitPath(t);

  writeFileSync(join(run.pluginDataDir, 'afk-active'), `${ run.dataDir }\n`);

  const hookRun = runWithPath(hook, path, {
    args: ['claude/autonomia/afk/prompt'],
    input: JSON.stringify({ session_id: run.sessionId, prompt: '/afk off', cwd: run.projectRoot }),
  });

  runWithPath(hook, path, {
    args: ['claude/autonomia/afk/command', run.pluginDataDir, run.sessionId],
    input: '',
  });

  const read = readRunState(run.dataDir, run.sessionId);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.ok(read.kind === 'run');
  assert.equal(read.state.endReason, 'off');
});

test('writes the reply row of the run the marker names under another configuration', (t) => {
  const run = makeAfkRun(t);
  const record = join(run.state.runDirectory, 'record.jsonl');

  writeFileSync(join(run.pluginDataDir, 'afk-active'), `${ run.dataDir }\n`);
  writeFileSync(record, `${ JSON.stringify(ASK_ROW) }\n`);

  const hookRun = runHook(
    { ...makeHook(t), pluginDataDir: run.pluginDataDir },
    { session_id: run.sessionId, prompt: 'the first' },
  );

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.match(readFileSync(record, 'utf8'), /\n\{"n":2,[^\n]*"kind":"reply"[^\n]*\}\n$/u);
});

function makeHook(t: TestContext): Hook {
  const { configDirectory, home, pluginDataDir, stateDirectory } = makeStateDirs(t, {
    plugin: 'autonomia',
    origin: 'inline',
  });

  return {
    pluginDataDir,
    dataDir: stateDirectory,
    projectRoot: makeTempRepo(t),
    configDir: configDirectory,
    home,
  };
}

function runHook(hook: Hook, payload: Readonly<Record<string, string>>): SpawnSyncReturns<string> {
  return runHookText(hook, JSON.stringify(payload));
}

function runHookText(hook: Hook, input: string): SpawnSyncReturns<string> {
  return spawnWithInput('bash', [RUN_SH, 'claude/autonomia/afk/prompt'], {
    encoding: 'utf8',
    input,
    env: {
      ...process.env,
      CLAUDE_PLUGIN_DATA: hook.pluginDataDir,
      CLAUDE_PROJECT_DIR: hook.projectRoot,
      CLAUDE_CONFIG_DIR: hook.configDir,
      HOME: hook.home,
    },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// The runner with the program and arguments args, given input on stdin, in
// the hook's environment with PATH path.
function runWithPath(
  hook: Hook,
  path: string,
  program: { readonly args: readonly string[]; readonly input: string },
): SpawnSyncReturns<string> {
  return spawnWithInput('bash', [RUN_SH, ...program.args], {
    encoding: 'utf8',
    input: program.input,
    env: {
      ...process.env,
      PATH: path,
      CLAUDE_PLUGIN_DATA: hook.pluginDataDir,
      CLAUDE_PROJECT_DIR: hook.projectRoot,
      CLAUDE_CONFIG_DIR: hook.configDir,
      HOME: hook.home,
    },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// A PATH of one directory holding node, the bash and dirname the runner
// needs and the cat its shell step reads stdin by, and no git.
function makeNoGitPath(t: TestContext): string {
  const bin = makeTempDir(t);

  symlinkSync(process.execPath, join(bin, 'node'));
  symlinkSync(findTool('bash'), join(bin, 'bash'));
  symlinkSync(findTool('dirname'), join(bin, 'dirname'));
  symlinkSync(findTool('cat'), join(bin, 'cat'));

  return bin;
}

// The path of the named tool on PATH. dash, the sh of Ubuntu, answers
// `command -v` for its first name only, so each tool is looked up alone.
function findTool(name: string): string {
  const lookup = spawnSync('sh', ['-c', 'command -v "$1"', 'sh', name], { encoding: 'utf8' });

  return lookup.stdout.trim();
}
