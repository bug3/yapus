import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  AGENTS,
  OLD_AGENTS,
} from '../../../../../hooks/claude/orchestra/record-agent-row.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude/orchestra/status/main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const PLUGIN = { plugin: 'orchestra', origin: 'inline' } as const;
const LAUNCH = {
  time: '2026-11-17T22:00:00Z',
  hook: 'launch',
  sessionId: 's1',
  subject: 'orchestra:finisher',
  allowed: true,
  reason: '',
  description: '[deep] S2 x',
  toolUseId: 'toolu_1',
};
const BACKGROUND_END = {
  time: '2026-11-17T22:00:01Z',
  hook: 'end',
  sessionId: 's1',
  subject: 'orchestra:finisher',
  toolUseId: 'toolu_1',
  agentId: 'a1',
  status: 'async_launched',
  capped: false,
};
// A transcript line with a tool call that no line answers.
const BASH_CALL = {
  type: 'assistant',
  timestamp: '2026-11-17T22:48:35.209Z',
  message: { content: [{ type: 'tool_use', id: 'call_1', name: 'Bash', input: {} }] },
};

test('prints the defaults and no launches for an empty data dir', (t) => {
  const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);
  const run = runStatus([pluginDataDir, 's1'], makeTempDir(t), env);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.equal(
    run.stdout,
    'mode: on (default)\nbug hunt: off (default)\nlaunch limit: 60 (default)\n'
      + 'launches this session: 0\n',
  );
});

test('prints the global mode, bug hunt and limit with the source global', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'mode'), 'off');
  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'bug-hunt'), 'on');
  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'launch-limit'), '7');

  assert.equal(
    runStatus([pluginDataDir, 's1'], makeTempDir(t), env).stdout,
    'mode: off (global)\nbug hunt: on (global)\nlaunch limit: 7 (global)\n'
      + 'launches this session: 0\n',
  );
});

test('prints the session mode, bug hunt and limit over the global ones', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'mode'), 'off');
  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'bug-hunt'), 'off');
  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'launch-limit'), '7');
  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'mode'), 'on');
  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'bug-hunt'), 'on');
  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'launch-limit'), '9');

  assert.equal(
    runStatus([pluginDataDir, 's1'], makeTempDir(t), env).stdout,
    'mode: on (session)\nbug hunt: on (session)\nlaunch limit: 9 (session)\n'
      + 'launches this session: 0\n',
  );
});

test('names the file of an invalid mode and keeps going', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'mode'), 'maybe');

  const run = runStatus([pluginDataDir, 's1'], makeTempDir(t), env);

  assert.equal(run.status, 0);
  assert.equal(
    run.stdout,
    `mode: ${ join(dataDir, 'global', 'orchestra', 'mode') } holds no mode\nbug hunt: off (default)\n`
      + 'launch limit: 60 (default)\nlaunches this session: 0\n',
  );
});

test('names the file of an invalid bug hunt and keeps going', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'bug-hunt'), 'yes');

  const run = runStatus([pluginDataDir, 's1'], makeTempDir(t), env);

  assert.equal(run.status, 0);
  assert.equal(
    run.stdout,
    `mode: on (default)\nbug hunt: ${ join(dataDir, 'global', 'orchestra', 'bug-hunt') } holds no bug hunt state\n`
      + 'launch limit: 60 (default)\nlaunches this session: 0\n',
  );
});

test('names a bug hunt switch file it cannot read and keeps going', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const path = join(dataDir, 'sessions', 's1', 'orchestra', 'bug-hunt');

  mkdirSync(path, { recursive: true });

  const run = runStatus([pluginDataDir, 's1'], makeTempDir(t), env);
  const [mode, bugHunt = '', ...rest] = run.stdout.split('\n');

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.deepEqual(
    [mode, ...rest],
    ['mode: on (default)', 'launch limit: 60 (default)', 'launches this session: 0', ''],
  );
  assert.ok(bugHunt.startsWith(`bug hunt: cannot read ${ path }: EISDIR`), bugHunt);
  assert.ok(bugHunt.endsWith('; the person replaces it with a file that holds on or off'));
});

test('names the file of an invalid limit and keeps going', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'launch-limit'), 'many');

  const run = runStatus([pluginDataDir, 's1'], makeTempDir(t), env);

  assert.equal(run.status, 0);
  assert.equal(
    run.stdout,
    'mode: on (default)\nbug hunt: off (default)\n'
      + `launch limit: ${ join(dataDir, 'sessions', 's1', 'orchestra', 'launch-limit') } `
      + 'holds no whole number\nlaunches this session: 0\n',
  );
});

test('counts the launches of this session only', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(dataDir, 'launches'));
  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'launches.log'), '+\n+\n+\n');
  mkdirSync(join(dataDir, 'sessions', 's2', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's2', 'orchestra', 'launches.log'), '+\n');

  assert.match(runStatus([pluginDataDir, 's1'], makeTempDir(t), env).stdout, /\nlaunches this session: 3\n$/u);
  assert.match(runStatus([pluginDataDir, 's2'], makeTempDir(t), env).stdout, /\nlaunches this session: 1\n$/u);
});

test('prints the call a background subagent waits on after the four lines', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const outputFile = join(makeTempDir(t), 'a1.output');

  mkdirSync(dataDir, { recursive: true });
  writeFileSync(outputFile, `${ JSON.stringify(BASH_CALL) }\n`);
  mkdirSync(dirname(join(dataDir, 'global', 'orchestra', AGENTS.name)), { recursive: true });
  writeFileSync(
    join(dataDir, 'global', 'orchestra', AGENTS.name),
    `${ JSON.stringify(LAUNCH) }\n${ JSON.stringify({ ...BACKGROUND_END, outputFile }) }\n`,
  );

  assert.match(
    runStatus([pluginDataDir, 's1'], makeTempDir(t), env).stdout,
    /\nlaunches this session: 0\nwaiting on Bash for \d+ min: \[deep\] S2 x\n$/u,
  );
});

test('names a background launch with no transcript after the four lines', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  mkdirSync(dirname(join(dataDir, 'global', 'orchestra', AGENTS.name)), { recursive: true });
  writeFileSync(
    join(dataDir, 'global', 'orchestra', AGENTS.name),
    `${ JSON.stringify(BACKGROUND_END) }\n`,
  );

  assert.match(
    runStatus([pluginDataDir, 's1'], makeTempDir(t), env).stdout,
    /\nlaunches this session: 0\nno transcript to read: orchestra:finisher\n$/u,
  );
});

test('renames a record under its old name and reads its rows', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  const rows = `${ JSON.stringify(BACKGROUND_END) }\n`;

  mkdirSync(dirname(join(dataDir, 'global', 'orchestra', OLD_AGENTS.name)), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', OLD_AGENTS.name), rows);

  assert.match(
    runStatus([pluginDataDir, 's1'], makeTempDir(t), env).stdout,
    /\nno transcript to read: orchestra:finisher\n$/u,
  );
  assert.deepEqual(
    [
      readFileSync(join(dataDir, 'global', 'orchestra', AGENTS.name), 'utf8'),
      existsSync(join(dataDir, 'global', 'orchestra', OLD_AGENTS.name)),
    ],
    [rows, false],
  );
});

test('runs through run.sh', (t) => {
  const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);
  const run = spawnSync(
    'bash',
    [RUN_SH, 'claude/orchestra/status', pluginDataDir, 's1'],
    { cwd: makeTempDir(t), encoding: 'utf8', env, timeout: SUBPROCESS_TIMEOUT_MS },
  );

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.match(run.stdout, /^mode: on \(default\)\n/u);
});

test('refuses a data dir that names no plugin with exit 2 and nothing written', (t) => {
  const { configDirectory, env } = makeStateDirs(t, PLUGIN);
  const dataDir = makeTempDir(t);
  const run = runStatus([dataDir, 's1'], makeTempDir(t), env);

  assert.deepEqual([run.status, run.stdout], [2, '']);
  assert.match(
    run.stderr,
    /^yapus orchestra status: the plugin data directory [^\n]* is not named <plugin>-<origin> [^\n]*\n$/u,
  );
  assert.deepEqual(
    [readdirSync(dataDir), existsSync(join(configDirectory, '.yapus'))],
    [[], false],
  );
});

for (const [name, args] of [
  ['an empty data dir', ['', 's1']],
  ['an unsafe id', ['/data/orchestra-inline', '../s1']],
  ['an empty id', ['/data/orchestra-inline', '']],
  ['a missing id', ['/data/orchestra-inline']],
  ['no arguments', []],
  ['an extra argument', ['/data/orchestra-inline', 's1', 'extra']],
] as const) {
  test(`refuses ${ name } with one usage line, exit 2 and no output`, (t) => {
    const cwd = makeTempDir(t);
    const run = runStatus(args, cwd, makeStateDirs(t, PLUGIN).env);

    assert.equal(run.status, 2);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /^yapus orchestra status: usage: [^\n]*\n$/u);
    assert.deepEqual(readdirSync(cwd), []);
  });
}

function runStatus(args: readonly string[], cwd: string, env: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
