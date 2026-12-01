import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const MAIN_PATH = join('claude', 'delegator', 'decisions', 'start', 'main.ts');
const MAIN = join(HOOKS, MAIN_PATH);
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const SESSION_ID = 's1';
const STARTUP = JSON.stringify({ session_id: SESSION_ID, source: 'startup' });

interface HookEnv {
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
  readonly dataDir: string;
  readonly projectRoot: string;
}

test('names the record directory under CLAUDE_CONFIG_DIR before HOME', (t) => {
  const hookEnv = makeHookEnv(t);
  const configDirectory = makeTempDir(t);
  const hookRun = runHook({ ...hookEnv.env, CLAUDE_CONFIG_DIR: configDirectory }, STARTUP);

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.ok(getAdditionalContext(hookRun.stdout).includes(
    `\`bash ${ RUN_SH } claude/delegator/decisions/record ${
      join(configDirectory, '.yapus', 'decisions') } ${ hookEnv.dataDir } ${ SESSION_ID } ${
      hookEnv.projectRoot }\``,
  ));
});

test('names the record directory and the person\'s rules under HOME/.claude', (t) => {
  const hookEnv = makeHookEnv(t);
  const additionalContext = getAdditionalContext(runHook(hookEnv.env, STARTUP).stdout);

  assert.ok(additionalContext.includes(
    ` ${ join(hookEnv.home, '.claude', '.yapus', 'decisions') } ${ hookEnv.dataDir } `,
  ));
  assert.ok(additionalContext.includes(
    ` for every project in ${ join(hookEnv.home, '.claude', '.yapus', 'memory', 'rules') }, `,
  ));
});

test('writes nothing and creates nothing in the directories it names', (t) => {
  const hookEnv = makeHookEnv(t);

  runHook(hookEnv.env, STARTUP);

  assert.deepEqual(
    [readdirSync(hookEnv.home), readdirSync(hookEnv.dataDir), readdirSync(hookEnv.projectRoot)],
    [[], [], []],
  );
});

// A relative directory would resolve against each program's working
// directory, and the person's command refuses one.
test('exits 2 with one line on stderr for a relative CLAUDE_CONFIG_DIR', (t) => {
  const hookEnv = makeHookEnv(t);
  const hookRun = runHook({ ...hookEnv.env, CLAUDE_CONFIG_DIR: '.claude' }, STARTUP);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [
    2,
    '',
    'yapus delegator decisions start: the configuration directory, CLAUDE_CONFIG_DIR or else '
    + '.claude under HOME, is not set or not an absolute path; the decision record\'s start text '
    + 'is not given\n',
  ]);
});

test('exits 0 with no output in a session switched off', (t) => {
  const hookEnv = makeHookEnv(t);

  mkdirSync(join(hookEnv.dataDir, 'sessions'));
  writeFileSync(join(hookEnv.dataDir, 'sessions', `${ SESSION_ID }.mode`), 'off\n');

  const hookRun = runHook(hookEnv.env, STARTUP);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('exits 2 with one line on stderr for stdin it cannot read', (t) => {
  const hookRun = runHook(makeHookEnv(t).env, '{');

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [
    2,
    '',
    'yapus delegator decisions start: stdin is not JSON; the decision record\'s start text is'
    + ' not given\n',
  ]);
});

// A code span turns a line break into a space, which would print another
// path to the runner.
test('exits 2 with one line on stderr when the plugin directory holds a line break', (t) => {
  const hooks = join(makeTempDir(t), 'plug\nin', 'hooks');

  cpSync(HOOKS, hooks, { recursive: true });

  const hookRun = spawnSync(process.execPath, [join(hooks, MAIN_PATH)], {
    encoding: 'utf8',
    env: makeHookEnv(t).env,
    input: STARTUP,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [
    2,
    '',
    'yapus delegator decisions start: the plugin directory holds a line break; the decision'
    + ' record\'s start text is not given\n',
  ]);
});

test('exits 0 through the bash entry point', (t) => {
  const entryRun = spawnSync('bash', [RUN_SH, 'claude/delegator/decisions/start'], {
    encoding: 'utf8',
    env: makeHookEnv(t).env,
    input: STARTUP,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([entryRun.status, entryRun.stderr], [0, '']);
});

function runHook(env: NodeJS.ProcessEnv, stdinText: string) {
  return spawnSync(process.execPath, [MAIN], {
    cwd: env.TMPDIR,
    encoding: 'utf8',
    env,
    input: stdinText,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// The caller's environment with CLAUDE_CONFIG_DIR empty, HOME and TMPDIR in the
// test's own directory, and the plugin data directory and the project in
// others.
function makeHookEnv(t: TestContext): HookEnv {
  const home = makeTempDir(t);
  const dataDir = makeTempDir(t);
  const projectRoot = makeTempDir(t);

  return {
    env: {
      ...process.env,
      // Empty reads as not set, so the record directory falls back to HOME.
      CLAUDE_CONFIG_DIR: '',
      HOME: home,
      TMPDIR: home,
      CLAUDE_PLUGIN_DATA: dataDir,
      CLAUDE_PROJECT_DIR: projectRoot,
    },
    home,
    dataDir,
    projectRoot,
  };
}

function getAdditionalContext(stdout: string): string {
  const output: unknown = JSON.parse(stdout);

  assert.ok(isRecord(output) && isRecord(output.hookSpecificOutput));

  return String(output.hookSpecificOutput.additionalContext);
}
