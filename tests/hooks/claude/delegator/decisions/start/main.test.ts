import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
const RECORD_FILE = `${ SESSION_ID }_record.json`;
const CRASH = 'the context crashed';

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

test('writes only the session\'s record file in the directories it names', (t) => {
  const hookEnv = makeHookEnv(t);

  runHook(hookEnv.env, STARTUP);

  assert.deepEqual(
    [
      readdirSync(hookEnv.home),
      readdirSync(hookEnv.dataDir),
      readdirSync(join(hookEnv.dataDir, 'sessions')),
      readdirSync(hookEnv.projectRoot),
    ],
    [[], ['sessions'], [RECORD_FILE], []],
  );
});

test('writes the record directory under HOME/.claude to the session\'s file', (t) => {
  const hookEnv = makeHookEnv(t);

  runHook(hookEnv.env, STARTUP);

  assert.deepEqual(
    readRecordFile(hookEnv),
    formatRecordFile(join(hookEnv.home, '.claude', '.yapus', 'decisions')),
  );
});

test('writes the record directory under CLAUDE_CONFIG_DIR to the session\'s file', (t) => {
  const hookEnv = makeHookEnv(t);
  const configDirectory = makeTempDir(t);

  runHook({ ...hookEnv.env, CLAUDE_CONFIG_DIR: configDirectory }, STARTUP);

  assert.deepEqual(
    readRecordFile(hookEnv),
    formatRecordFile(join(configDirectory, '.yapus', 'decisions')),
  );
});

test('gives the start text and the failed write as a system message at exit 0', (t) => {
  const hookEnv = makeHookEnv(t);

  writeFileSync(join(hookEnv.dataDir, 'sessions'), '');

  const hookRun = runHook(hookEnv.env, STARTUP);

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.ok(getAdditionalContext(hookRun.stdout).includes(
    ` claude/delegator/decisions/record ${
      join(hookEnv.home, '.claude', '.yapus', 'decisions') } ${ hookEnv.dataDir } `,
  ));
  assertFileFailure(getSystemMessage(hookRun.stdout), 'write', hookEnv);
});

test('gives the failed write alone as a system message in a session switched off', (t) => {
  const hookEnv = makeHookEnv(t);

  // A directory in the file's place, which the written file cannot replace.
  mkdirSync(join(hookEnv.dataDir, 'sessions', RECORD_FILE, 'held'), { recursive: true });
  writeFileSync(join(hookEnv.dataDir, 'sessions', `${ SESSION_ID }_mode`), 'off\n');

  const hookRun = runHook(hookEnv.env, STARTUP);
  const output: unknown = JSON.parse(hookRun.stdout);

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.ok(isRecord(output));
  assert.deepEqual(Object.keys(output), ['systemMessage']);
  assertFileFailure(getSystemMessage(hookRun.stdout), 'write', hookEnv);
});

// Exit 2 at SessionStart shows the person stderr alone, so a failed write
// joins the hook's own failure line there.
test('joins the failed write to the hook\'s own failure line at exit 2', (t) => {
  const hookEnv = makeHookEnv(t);

  writeFileSync(join(hookEnv.dataDir, 'sessions'), '');

  const hookRun = runHook({ ...hookEnv.env, CLAUDE_PROJECT_DIR: 'project' }, STARTUP);
  const [line = '', ...rest] = hookRun.stderr.split('\n');

  assert.deepEqual([hookRun.status, hookRun.stdout, rest], [2, '', ['']]);
  assertFileFailure(line.slice(0, line.indexOf('; CLAUDE_PROJECT_DIR ')), 'write', hookEnv);
  assert.ok(line.endsWith(
    '; CLAUDE_PROJECT_DIR is not an absolute path; the decision record\'s start text is not given',
  ));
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
  assert.deepEqual(readdirSync(hookEnv.dataDir), []);
});

// A file an earlier start of the session wrote would name a directory this
// start does not have, and /delegator:discussion would read it as current.
test('removes the session\'s file an earlier start wrote when it has no record directory', (t) => {
  const hookEnv = makeHookEnv(t);

  writeEarlierRecordFile(hookEnv);

  const hookRun = runHook({ ...hookEnv.env, CLAUDE_CONFIG_DIR: '.claude' }, STARTUP);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [
    2,
    '',
    'yapus delegator decisions start: the configuration directory, CLAUDE_CONFIG_DIR or else '
    + '.claude under HOME, is not set or not an absolute path; the decision record\'s start text '
    + 'is not given\n',
  ]);
  assert.deepEqual(readdirSync(join(hookEnv.dataDir, 'sessions')), []);
});

test('removes the earlier file in a session switched off with no record directory', (t) => {
  const hookEnv = makeHookEnv(t);

  writeEarlierRecordFile(hookEnv);
  writeFileSync(join(hookEnv.dataDir, 'sessions', `${ SESSION_ID }_mode`), 'off\n');

  const hookRun = runHook({ ...hookEnv.env, CLAUDE_CONFIG_DIR: '.claude' }, STARTUP);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.deepEqual(readdirSync(join(hookEnv.dataDir, 'sessions')), [`${ SESSION_ID }_mode`]);
});

test('gives the failed removal alone as a system message in a session switched off', (t) => {
  const hookEnv = makeHookEnv(t);

  // A directory in the file's place, which a removal of a file cannot remove.
  mkdirSync(join(hookEnv.dataDir, 'sessions', RECORD_FILE, 'held'), { recursive: true });
  writeFileSync(join(hookEnv.dataDir, 'sessions', `${ SESSION_ID }_mode`), 'off\n');

  const hookRun = runHook({ ...hookEnv.env, CLAUDE_CONFIG_DIR: '.claude' }, STARTUP);
  const output: unknown = JSON.parse(hookRun.stdout);

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.ok(isRecord(output));
  assert.deepEqual(Object.keys(output), ['systemMessage']);
  assertFileFailure(getSystemMessage(hookRun.stdout), 'remove', hookEnv);
});

test('joins the failed removal to the hook\'s own failure line at exit 2', (t) => {
  const hookEnv = makeHookEnv(t);

  mkdirSync(join(hookEnv.dataDir, 'sessions', RECORD_FILE, 'held'), { recursive: true });

  const hookRun = runHook({ ...hookEnv.env, CLAUDE_CONFIG_DIR: '.claude' }, STARTUP);
  const [line = '', ...rest] = hookRun.stderr.split('\n');

  assert.deepEqual([hookRun.status, hookRun.stdout, rest], [2, '', ['']]);
  assertFileFailure(
    line.slice(0, line.indexOf('; the configuration directory')), 'remove', hookEnv,
  );
  assert.ok(line.endsWith(
    '; the configuration directory, CLAUDE_CONFIG_DIR or else .claude under HOME, is not set or '
    + 'not an absolute path; the decision record\'s start text is not given',
  ));
});

test('writes the session\'s file when the context crashes', (t) => {
  const hookEnv = makeHookEnv(t);
  const hookRun = runCrashingHook(t, hookEnv.env);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [
    2,
    '',
    `yapus delegator decisions start: crashed: ${ CRASH }; fix the hook\n`,
  ]);
  assert.deepEqual(
    readRecordFile(hookEnv),
    formatRecordFile(join(hookEnv.home, '.claude', '.yapus', 'decisions')),
  );
});

test('removes the earlier file when the context crashes with no record directory', (t) => {
  const hookEnv = makeHookEnv(t);

  writeEarlierRecordFile(hookEnv);
  runCrashingHook(t, { ...hookEnv.env, CLAUDE_CONFIG_DIR: '.claude' });

  assert.deepEqual(readdirSync(join(hookEnv.dataDir, 'sessions')), []);
});

test('joins the failed write to the crash line', (t) => {
  const hookEnv = makeHookEnv(t);

  writeFileSync(join(hookEnv.dataDir, 'sessions'), '');

  const [line = '', ...rest] = runCrashingHook(t, hookEnv.env).stderr.split('\n');

  assert.deepEqual(rest, ['']);
  assertFileFailure(line.slice(0, line.indexOf('; crashed: ')), 'write', hookEnv);
  assert.ok(line.endsWith(`; crashed: ${ CRASH }; fix the hook`));
});

test('exits 0 with no output in a session switched off', (t) => {
  const hookEnv = makeHookEnv(t);

  mkdirSync(join(hookEnv.dataDir, 'sessions'));
  writeFileSync(join(hookEnv.dataDir, 'sessions', `${ SESSION_ID }_mode`), 'off\n');

  const hookRun = runHook(hookEnv.env, STARTUP);

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('writes the record directory to the session\'s file in a session switched off', (t) => {
  const hookEnv = makeHookEnv(t);

  mkdirSync(join(hookEnv.dataDir, 'sessions'));
  writeFileSync(join(hookEnv.dataDir, 'sessions', `${ SESSION_ID }_mode`), 'off\n');
  runHook(hookEnv.env, STARTUP);

  assert.deepEqual(
    readRecordFile(hookEnv),
    formatRecordFile(join(hookEnv.home, '.claude', '.yapus', 'decisions')),
  );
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

function runHook(env: NodeJS.ProcessEnv, stdinText: string, main = MAIN) {
  return spawnSync(process.execPath, [main], {
    cwd: env.TMPDIR,
    encoding: 'utf8',
    env,
    input: stdinText,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// The hook from a copy of the hook tree whose context throws, a defect no
// input reaches.
function runCrashingHook(t: TestContext, env: NodeJS.ProcessEnv) {
  const hooks = join(makeTempDir(t), 'hooks');

  cpSync(HOOKS, hooks, { recursive: true });
  writeFileSync(
    join(hooks, 'claude', 'delegator', 'decisions', 'start', 'get-context.ts'),
    `export const NOT_GIVEN = 'not given';\n\nexport function getContext(): never {\n  throw new Error('${ CRASH }');\n}\n`,
  );

  return runHook(env, STARTUP, join(hooks, MAIN_PATH));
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

function getSystemMessage(stdout: string): string {
  const output: unknown = JSON.parse(stdout);

  assert.ok(isRecord(output));

  return String(output.systemMessage);
}

// The failed write's or removal's message: the file, the cause the system gave, and what
// to do next.
function assertFileFailure(message: string, action: string, hookEnv: HookEnv): void {
  assert.ok(message.startsWith(`yapus delegator decisions start: cannot ${ action } ${
    join(hookEnv.dataDir, 'sessions', RECORD_FILE) }: `));
  assert.ok(message.endsWith(
    '; clear what blocks that path or make its directory writable, then resume the session',
  ));
}

// The file a start with a record directory wrote earlier in the session.
function writeEarlierRecordFile(hookEnv: HookEnv): void {
  mkdirSync(join(hookEnv.dataDir, 'sessions'));
  writeFileSync(
    join(hookEnv.dataDir, 'sessions', RECORD_FILE),
    formatRecordFile(join(hookEnv.home, '.claude', '.yapus', 'decisions')),
  );
}

function readRecordFile(hookEnv: HookEnv): string {
  return readFileSync(join(hookEnv.dataDir, 'sessions', RECORD_FILE), 'utf8');
}

// The file's text in the D2 form of the repository's JSON.
function formatRecordFile(recordDirectory: string): string {
  return `{\n  "recordDirectory": ${ JSON.stringify(recordDirectory) }\n}\n`;
}
