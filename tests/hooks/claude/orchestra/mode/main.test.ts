import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude/orchestra/mode/main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const POLICY = readFileSync(join(HOOKS, 'claude/orchestra/policy/policy.md'), 'utf8');
const OFF_LINE = readFileSync(join(HOOKS, 'claude/orchestra/mode/off.md'), 'utf8');
const SUBPROCESS_TIMEOUT_MS = 10000;
const PLUGIN = { plugin: 'orchestra', origin: 'inline' } as const;

test('writes on for the session and prints the policy', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const path = join(dataDir, 'sessions', 's1', 'orchestra', 'mode');
  const run = runMode([pluginDataDir, 's1', 'on'], makeTempDir(t), env);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.equal(readFileSync(path, 'utf8'), 'on\n');
  assert.equal(run.stdout, `wrote ${ path }; this session is on (session)\n${ POLICY }`);
});

test('prints the hybrid rules after the policy when orchestra comes back on', (t) => {
  const { pluginDataDir, stateDirectory, env } = makeStateDirs(t, PLUGIN);
  const cwd = makeTempDir(t);
  const dir = join(stateDirectory, 'sessions', 's1', 'orchestra');

  runMode([pluginDataDir, 's1', 'off'], cwd, env);
  writeFileSync(join(dir, 'hybrid'), 'on');
  const run = runMode([pluginDataDir, 's1', 'on'], cwd, env);

  assert.equal(run.status, 0);
  assert.ok(run.stdout.includes(`${ POLICY }\nHybrid mode is on`));
  assert.ok(run.stdout.includes(`claude/orchestra/hybrid/outcome ${ stateDirectory } s1`));
});

test('writes off for the session and prints the off line', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const path = join(dataDir, 'sessions', 's1', 'orchestra', 'mode');
  const run = runMode([pluginDataDir, 's1', 'off'], makeTempDir(t), env);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.equal(readFileSync(path, 'utf8'), 'off\n');
  assert.equal(run.stdout, `wrote ${ path }; this session is off (session)\n${ OFF_LINE }`);
});

test('writes the global file with --global after the value', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const path = join(dataDir, 'global', 'orchestra', 'mode');
  const run = runMode([pluginDataDir, 's1', 'off', '--global'], makeTempDir(t), env);

  assert.equal(run.status, 0);
  assert.equal(readFileSync(path, 'utf8'), 'off\n');
  assert.equal(existsSync(join(dataDir, 'sessions')), false);
  assert.equal(run.stdout, `wrote ${ path }; this session is off (global)\n${ OFF_LINE }`);
});

test('writes the global file with --global before the value', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const path = join(dataDir, 'global', 'orchestra', 'mode');
  const run = runMode([pluginDataDir, 's1', '--global', 'on'], makeTempDir(t), env);

  assert.equal(run.status, 0);
  assert.equal(readFileSync(path, 'utf8'), 'on\n');
  assert.equal(run.stdout, `wrote ${ path }; this session is on (global)\n${ POLICY }`);
});

test('says a session file overrides a global write', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, 'global', 'orchestra', 'mode');

  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'mode'), 'off\n');

  const run = runMode([pluginDataDir, 's1', 'on', '--global'], makeTempDir(t), env);

  assert.equal(run.status, 0);
  assert.equal(readFileSync(path, 'utf8'), 'on\n');
  assert.equal(run.stdout, `wrote ${ path }; this session is off (session)\n${ OFF_LINE }`);
});

test('prints the policy when the mode in force is invalid', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  const bad = join(dataDir, 'sessions', 's1', 'orchestra', 'mode');
  const path = join(dataDir, 'global', 'orchestra', 'mode');

  mkdirSync(dirname(bad), { recursive: true });
  writeFileSync(bad, 'maybe\n');

  const run = runMode([pluginDataDir, 's1', 'off', '--global'], makeTempDir(t), env);

  assert.equal(run.status, 0);
  assert.equal(readFileSync(path, 'utf8'), 'off\n');
  assert.equal(
    run.stdout,
    `wrote ${ path }; ${ bad } holds no mode, so the rules apply\n${ POLICY }`,
  );
});

test('does not touch another session', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  runMode([pluginDataDir, 's1', 'off'], makeTempDir(t), env);

  assert.deepEqual(
    readdirSync(join(dataDir, 'sessions'), { recursive: true }).sort(),
    ['s1', join('s1', 'orchestra'), join('s1', 'orchestra', 'mode')],
  );
});

test('runs through run.sh', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const run = spawnSync(
    'bash',
    [RUN_SH, 'claude/orchestra/mode', pluginDataDir, 's1', 'off'],
    { cwd: makeTempDir(t), encoding: 'utf8', env, timeout: SUBPROCESS_TIMEOUT_MS },
  );

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.equal(
    readFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'mode'), 'utf8'),
    'off\n',
  );
  assert.match(run.stdout, /^wrote [^\n]*; this session is off \(session\)\n/u);
});

test('refuses a data dir that names no plugin with exit 2 and nothing written', (t) => {
  const { configDirectory, env } = makeStateDirs(t, PLUGIN);
  const dataDir = makeTempDir(t);
  const run = runMode([dataDir, 's1', 'on'], makeTempDir(t), env);

  assert.deepEqual([run.status, run.stdout], [2, '']);
  assert.match(
    run.stderr,
    /^yapus orchestra mode: the plugin data directory [^\n]* is not named <plugin>-<origin> [^\n]*\n$/u,
  );
  assert.deepEqual(
    [readdirSync(dataDir), existsSync(join(configDirectory, '.yapus'))],
    [[], false],
  );
});

for (const [name, args] of [
  ['an empty data dir', ['', 's1', 'on']],
  ['an unsafe id', ['DIR', '../s1', 'on']],
  ['an empty id', ['DIR', '', 'on']],
  ['no value', ['DIR', 's1']],
  ['only --global', ['DIR', 's1', '--global']],
  ['two values', ['DIR', 's1', 'on', 'off']],
  ['the same value twice', ['DIR', 's1', 'on', 'on']],
  ['an unknown value', ['DIR', 's1', 'maybe']],
  ['--global twice', ['DIR', 's1', 'on', '--global', '--global']],
  ['an unknown flag', ['DIR', 's1', 'on', '--force']],
] as const) {
  test(`refuses ${ name } with one usage line, exit 2 and nothing written`, (t) => {
    const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
    const cwd = makeTempDir(t);
    const given = args.map((arg) => (arg === 'DIR' ? pluginDataDir : arg));
    const run = runMode(given, cwd, env);

    assert.equal(run.status, 2);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /^yapus orchestra mode: usage: [^\n]*\n$/u);
    assert.deepEqual([readdirSync(pluginDataDir), existsSync(dataDir)], [[], false]);
    assert.deepEqual(readdirSync(cwd), []);
  });
}

function runMode(args: readonly string[], cwd: string, env: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
