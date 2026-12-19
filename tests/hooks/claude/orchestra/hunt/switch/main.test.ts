import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const HUNT = join(HOOKS, 'claude/orchestra/hunt');
const MAIN = join(HUNT, 'switch', 'main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const TEMPLATE = readFileSync(join(HUNT, 'hunt.md'), 'utf8');
const PROJECT = '/home/person/work/app';
const SUBPROCESS_TIMEOUT_MS = 10000;
const PLUGIN = { plugin: 'orchestra', origin: 'inline' } as const;

test('writes on for the session and prints the session text with its count command', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const path = join(dataDir, 'sessions', 's1', 'orchestra', 'bug-hunt');
  const run = runSwitch([pluginDataDir, 's1', PROJECT, 'on'], makeTempDir(t), env);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.equal(readFileSync(path, 'utf8'), 'on\n');
  assert.equal(
    run.stdout,
    `wrote ${ path }; this session's bug hunt is on (session)\n${ makeText(dataDir, 's1') }`,
  );
});

// The count runs later, in a shell whose environment names no plugin data
// directory and another configuration directory, and from another directory,
// and still reads the switch the session wrote.
test('prints a count command that reads the session\'s switch from anywhere', (t) => {
  const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);
  const on = runSwitch([pluginDataDir, 's1', PROJECT, 'on'], makeTempDir(t), env);
  const command = /`(bash [^`]+)`/u.exec(on.stdout)?.[1] ?? '';

  runSwitch([pluginDataDir, 's1', PROJECT, 'off'], makeTempDir(t), env);

  const other = makeTempDir(t);
  const count = spawnSync('bash', ['-c', `${ command } HEAD`], {
    cwd: other,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: other, CLAUDE_CONFIG_DIR: other },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual(
    [count.status, count.stdout, count.stderr],
    [0, 'bug hunt: none, the switch is off (session)\n', ''],
  );
});

test('writes off for the session and prints no session text', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const path = join(dataDir, 'sessions', 's1', 'orchestra', 'bug-hunt');
  const run = runSwitch([pluginDataDir, 's1', PROJECT, 'off'], makeTempDir(t), env);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.equal(readFileSync(path, 'utf8'), 'off\n');
  assert.equal(run.stdout, `wrote ${ path }; this session's bug hunt is off (session)\n`);
});

test('writes the global file with --global after the value', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const path = join(dataDir, 'global', 'orchestra', 'bug-hunt');
  const run = runSwitch([pluginDataDir, 's1', PROJECT, 'on', '--global'], makeTempDir(t), env);

  assert.equal(run.status, 0);
  assert.equal(readFileSync(path, 'utf8'), 'on\n');
  assert.equal(existsSync(join(dataDir, 'sessions')), false);
  assert.equal(
    run.stdout,
    `wrote ${ path }; this session's bug hunt is on (global)\n${ makeText(dataDir, 's1') }`,
  );
});

test('writes the global file with --global before the value', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const path = join(dataDir, 'global', 'orchestra', 'bug-hunt');
  const run = runSwitch([pluginDataDir, 's1', PROJECT, '--global', 'off'], makeTempDir(t), env);

  assert.equal(run.status, 0);
  assert.equal(readFileSync(path, 'utf8'), 'off\n');
  assert.equal(run.stdout, `wrote ${ path }; this session's bug hunt is off (global)\n`);
});

test('says a session file overrides a global write', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, 'global', 'orchestra', 'bug-hunt');

  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'bug-hunt'), 'off\n');

  const run = runSwitch([pluginDataDir, 's1', PROJECT, 'on', '--global'], makeTempDir(t), env);

  assert.equal(run.status, 0);
  assert.equal(readFileSync(path, 'utf8'), 'on\n');
  assert.equal(run.stdout, `wrote ${ path }; this session's bug hunt is off (session)\n`);
});

test('writes on in a session switched off and says the session text is not given', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, 'sessions', 's1', 'orchestra', 'bug-hunt');

  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'mode'), 'off\n');

  const run = runSwitch([pluginDataDir, 's1', PROJECT, 'on'], makeTempDir(t), env);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.equal(readFileSync(path, 'utf8'), 'on\n');
  assert.equal(
    run.stdout,
    `wrote ${ path }; this session's bug hunt is on (session); orchestra is off in this `
    + 'session, so the bug hunt text is not given\n',
  );
});

test('writes on --global with orchestra off for every session and gives no session text', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, 'global', 'orchestra', 'bug-hunt');

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'mode'), 'off\n');

  const run = runSwitch([pluginDataDir, 's1', PROJECT, 'on', '--global'], makeTempDir(t), env);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.equal(readFileSync(path, 'utf8'), 'on\n');
  assert.equal(
    run.stdout,
    `wrote ${ path }; this session's bug hunt is on (global); orchestra is off in this `
    + 'session, so the bug hunt text is not given\n',
  );
});

test('writes off in a session switched off with the reply of off', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, 'sessions', 's1', 'orchestra', 'bug-hunt');

  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'mode'), 'off\n');

  const run = runSwitch([pluginDataDir, 's1', PROJECT, 'off'], makeTempDir(t), env);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.equal(readFileSync(path, 'utf8'), 'off\n');
  assert.equal(run.stdout, `wrote ${ path }; this session's bug hunt is off (session)\n`);
});

test('names an invalid switch file in force and prints no session text', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  const bad = join(dataDir, 'sessions', 's1', 'orchestra', 'bug-hunt');
  const path = join(dataDir, 'global', 'orchestra', 'bug-hunt');

  mkdirSync(dirname(bad), { recursive: true });
  writeFileSync(bad, 'maybe\n');

  const run = runSwitch([pluginDataDir, 's1', PROJECT, 'on', '--global'], makeTempDir(t), env);

  assert.equal(run.status, 0);
  assert.equal(readFileSync(path, 'utf8'), 'on\n');
  assert.equal(run.stdout, `wrote ${ path }; ${ bad } holds no bug hunt state\n`);
});

test('writes the global file and exits 2 naming a session file it cannot read', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const bad = join(dataDir, 'sessions', 's1', 'orchestra', 'bug-hunt');

  mkdirSync(bad, { recursive: true });

  const run = runSwitch([pluginDataDir, 's1', PROJECT, 'on', '--global'], makeTempDir(t), env);

  assert.deepEqual([run.status, run.stdout], [2, '']);
  assert.equal(readFileSync(join(dataDir, 'global', 'orchestra', 'bug-hunt'), 'utf8'), 'on\n');
  assert.ok(run.stderr.startsWith(`yapus orchestra hunt switch: cannot read ${ bad }: EISDIR`));
  assert.ok(run.stderr.endsWith('; the person replaces it with a file that holds on or off\n'));
});

test('writes the switch and exits 2 naming it when the session text cannot be given', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const path = join(dataDir, 'sessions', 's1', 'orchestra', 'bug-hunt');
  const run = runSwitch([pluginDataDir, 's1', '/work\n/other', 'on'], makeTempDir(t), env);

  assert.equal(run.status, 2);
  assert.equal(run.stdout, '');
  assert.equal(
    run.stderr,
    `yapus orchestra hunt switch: wrote ${ path }; this session's bug hunt is on (session); `
    + 'the project directory holds a line break; the bug hunt\'s session text is not given; '
    + 'the person fixes that and runs /orchestra:bug-hunt on\n',
  );
  assert.equal(readFileSync(path, 'utf8'), 'on\n');
});

for (const [name, projectRoot] of [['an empty', ''], ['a relative', 'work/app']] as const) {
  test(`writes off for the session with ${ name } project path`, (t) => {
    const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
    const path = join(dataDir, 'sessions', 's1', 'orchestra', 'bug-hunt');
    const run = runSwitch([pluginDataDir, 's1', projectRoot, 'off'], makeTempDir(t), env);

    assert.deepEqual([run.status, run.stderr], [0, '']);
    assert.equal(readFileSync(path, 'utf8'), 'off\n');
    assert.equal(run.stdout, `wrote ${ path }; this session's bug hunt is off (session)\n`);
  });
}

test('writes off --global and exits 2 naming it under a session file that reads on', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, 'global', 'orchestra', 'bug-hunt');

  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'bug-hunt'), 'on\n');

  const run = runSwitch([pluginDataDir, 's1', 'work/app', 'off', '--global'], makeTempDir(t), env);

  assert.equal(run.status, 2);
  assert.equal(run.stdout, '');
  assert.equal(
    run.stderr,
    `yapus orchestra hunt switch: wrote ${ path }; this session's bug hunt is on (session); `
    + 'CLAUDE_PROJECT_DIR is not an absolute path; the bug hunt\'s session text is not given; '
    + 'the person fixes that and runs /orchestra:bug-hunt on\n',
  );
  assert.equal(readFileSync(path, 'utf8'), 'off\n');
});

test('does not touch another session', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  runSwitch([pluginDataDir, 's1', PROJECT, 'off'], makeTempDir(t), env);

  assert.deepEqual(
    readdirSync(join(dataDir, 'sessions'), { recursive: true }).sort(),
    ['s1', join('s1', 'orchestra'), join('s1', 'orchestra', 'bug-hunt')],
  );
});

test('runs through run.sh', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const run = spawnSync(
    'bash',
    [RUN_SH, 'claude/orchestra/hunt/switch', pluginDataDir, 's1', PROJECT, 'off'],
    { cwd: makeTempDir(t), encoding: 'utf8', env, timeout: SUBPROCESS_TIMEOUT_MS },
  );

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.equal(
    readFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'bug-hunt'), 'utf8'),
    'off\n',
  );
  assert.match(run.stdout, /^wrote [^\n]*; this session's bug hunt is off \(session\)\n$/u);
});

test('refuses a data dir that names no plugin with exit 2 and nothing written', (t) => {
  const { configDirectory, env } = makeStateDirs(t, PLUGIN);
  const dataDir = makeTempDir(t);
  const run = runSwitch([dataDir, 's1', PROJECT, 'on'], makeTempDir(t), env);

  assert.deepEqual([run.status, run.stdout], [2, '']);
  assert.match(
    run.stderr,
    /^yapus orchestra hunt switch: the plugin data directory [^\n]* is not named <plugin>-<origin> [^\n]*\n$/u,
  );
  assert.deepEqual(
    [readdirSync(dataDir), existsSync(join(configDirectory, '.yapus'))],
    [[], false],
  );
});

for (const [name, args] of [
  ['an empty data dir', ['', 's1', PROJECT, 'on']],
  ['an unsafe id', ['DIR', '../s1', PROJECT, 'on']],
  ['an empty id', ['DIR', '', PROJECT, 'on']],
  ['no project directory', ['DIR', 's1']],
  ['a relative project directory with on', ['DIR', 's1', 'work/app', 'on']],
  ['an empty project directory with on --global', ['DIR', 's1', '', 'on', '--global']],
  ['no value', ['DIR', 's1', PROJECT]],
  ['only --global', ['DIR', 's1', PROJECT, '--global']],
  ['two values', ['DIR', 's1', PROJECT, 'on', 'off']],
  ['the same value twice', ['DIR', 's1', PROJECT, 'on', 'on']],
  ['an unknown value', ['DIR', 's1', PROJECT, 'maybe']],
  ['--global twice', ['DIR', 's1', PROJECT, 'on', '--global', '--global']],
  ['an unknown flag', ['DIR', 's1', PROJECT, 'on', '--force']],
] as const) {
  test(`refuses ${ name } with one usage line, exit 2 and nothing written`, (t) => {
    const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
    const cwd = makeTempDir(t);
    const given = args.map((arg) => (arg === 'DIR' ? pluginDataDir : arg));
    const run = runSwitch(given, cwd, env);

    assert.equal(run.status, 2);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /^yapus orchestra hunt switch: usage: [^\n]*\n$/u);
    assert.deepEqual([readdirSync(pluginDataDir), existsSync(dataDir)], [[], false]);
    assert.deepEqual(readdirSync(cwd), []);
  });
}

function makeText(dataDir: string, sessionId: string): string {
  const command = `\`bash ${ RUN_SH } claude/orchestra/hunt/count ${ dataDir } ${ sessionId } `
    + `${ PROJECT }\``;

  return TEMPLATE.replace('{command}', command);
}

function runSwitch(args: readonly string[], cwd: string, env: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
