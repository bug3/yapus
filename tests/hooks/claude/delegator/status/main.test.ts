import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  AGENTS_FILE,
  OLD_AGENTS_FILE,
} from '../../../../../hooks/claude/delegator/record-agent-row.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude', 'delegator', 'status', 'main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const PLUGIN = { plugin: 'delegator', origin: 'inline' } as const;
const LAUNCH = {
  time: '2026-11-17T22:00:00Z',
  hook: 'launch',
  sessionId: 's1',
  subject: 'delegator:finisher',
  allowed: true,
  reason: '',
  description: '[deep] S2 x',
  toolUseId: 'toolu_1',
};
const BACKGROUND_END = {
  time: '2026-11-17T22:00:01Z',
  hook: 'end',
  sessionId: 's1',
  subject: 'delegator:finisher',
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
  writeFileSync(join(dataDir, 'mode'), 'off');
  writeFileSync(join(dataDir, 'bug-hunt'), 'on');
  writeFileSync(join(dataDir, 'launch-limit'), '7');

  assert.equal(
    runStatus([pluginDataDir, 's1'], makeTempDir(t), env).stdout,
    'mode: off (global)\nbug hunt: on (global)\nlaunch limit: 7 (global)\n'
      + 'launches this session: 0\n',
  );
});

test('prints the session mode, bug hunt and limit over the global ones', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(join(dataDir, 'sessions'), { recursive: true });
  writeFileSync(join(dataDir, 'mode'), 'off');
  writeFileSync(join(dataDir, 'bug-hunt'), 'off');
  writeFileSync(join(dataDir, 'launch-limit'), '7');
  writeFileSync(join(dataDir, 'sessions', 's1_mode'), 'on');
  writeFileSync(join(dataDir, 'sessions', 's1_bug-hunt'), 'on');
  writeFileSync(join(dataDir, 'sessions', 's1_launch-limit'), '9');

  assert.equal(
    runStatus([pluginDataDir, 's1'], makeTempDir(t), env).stdout,
    'mode: on (session)\nbug hunt: on (session)\nlaunch limit: 9 (session)\n'
      + 'launches this session: 0\n',
  );
});

test('names the file of an invalid mode and keeps going', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, 'mode'), 'maybe');

  const run = runStatus([pluginDataDir, 's1'], makeTempDir(t), env);

  assert.equal(run.status, 0);
  assert.equal(
    run.stdout,
    `mode: ${ join(dataDir, 'mode') } holds no mode\nbug hunt: off (default)\n`
      + 'launch limit: 60 (default)\nlaunches this session: 0\n',
  );
});

test('names the file of an invalid bug hunt and keeps going', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, 'bug-hunt'), 'yes');

  const run = runStatus([pluginDataDir, 's1'], makeTempDir(t), env);

  assert.equal(run.status, 0);
  assert.equal(
    run.stdout,
    `mode: on (default)\nbug hunt: ${ join(dataDir, 'bug-hunt') } holds no bug hunt state\n`
      + 'launch limit: 60 (default)\nlaunches this session: 0\n',
  );
});

test('names a bug hunt switch file it cannot read and keeps going', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const path = join(dataDir, 'sessions', 's1_bug-hunt');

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

  mkdirSync(join(dataDir, 'sessions'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1_launch-limit'), 'many');

  const run = runStatus([pluginDataDir, 's1'], makeTempDir(t), env);

  assert.equal(run.status, 0);
  assert.equal(
    run.stdout,
    'mode: on (default)\nbug hunt: off (default)\n'
      + `launch limit: ${ join(dataDir, 'sessions', 's1_launch-limit') } `
      + 'holds no whole number\nlaunches this session: 0\n',
  );
});

test('counts the launches of this session only', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(dataDir, 'launches'));
  writeFileSync(join(dataDir, 'launches', 's1.log'), '+\n+\n+\n');
  writeFileSync(join(dataDir, 'launches', 's2.log'), '+\n');

  assert.match(runStatus([pluginDataDir, 's1'], makeTempDir(t), env).stdout, /\nlaunches this session: 3\n$/u);
  assert.match(runStatus([pluginDataDir, 's2'], makeTempDir(t), env).stdout, /\nlaunches this session: 1\n$/u);
});

test('prints the call a background subagent waits on after the four lines', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);
  const outputFile = join(makeTempDir(t), 'a1.output');

  mkdirSync(dataDir, { recursive: true });
  writeFileSync(outputFile, `${ JSON.stringify(BASH_CALL) }\n`);
  writeFileSync(
    join(dataDir, AGENTS_FILE),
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
  writeFileSync(join(dataDir, AGENTS_FILE), `${ JSON.stringify(BACKGROUND_END) }\n`);

  assert.match(
    runStatus([pluginDataDir, 's1'], makeTempDir(t), env).stdout,
    /\nlaunches this session: 0\nno transcript to read: delegator:finisher\n$/u,
  );
});

test('renames a record under its old name and reads its rows', (t) => {
  const { pluginDataDir, stateDirectory: dataDir, env } = makeStateDirs(t, PLUGIN);

  mkdirSync(dataDir, { recursive: true });
  const rows = `${ JSON.stringify(BACKGROUND_END) }\n`;

  writeFileSync(join(dataDir, OLD_AGENTS_FILE), rows);

  assert.match(
    runStatus([pluginDataDir, 's1'], makeTempDir(t), env).stdout,
    /\nno transcript to read: delegator:finisher\n$/u,
  );
  assert.deepEqual(
    [readFileSync(join(dataDir, AGENTS_FILE), 'utf8'), existsSync(join(dataDir, OLD_AGENTS_FILE))],
    [rows, false],
  );
});

test('runs through run.sh', (t) => {
  const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);
  const run = spawnSync(
    'bash',
    [RUN_SH, 'claude/delegator/status', pluginDataDir, 's1'],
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
    /^yapus delegator status: the plugin data directory [^\n]* is not named <plugin>-<origin> [^\n]*\n$/u,
  );
  assert.deepEqual(
    [readdirSync(dataDir), existsSync(join(configDirectory, '.yapus'))],
    [[], false],
  );
});

for (const [name, args] of [
  ['an empty data dir', ['', 's1']],
  ['an unsafe id', ['/data/delegator-inline', '../s1']],
  ['an empty id', ['/data/delegator-inline', '']],
  ['a missing id', ['/data/delegator-inline']],
  ['no arguments', []],
  ['an extra argument', ['/data/delegator-inline', 's1', 'extra']],
] as const) {
  test(`refuses ${ name } with one usage line, exit 2 and no output`, (t) => {
    const cwd = makeTempDir(t);
    const run = runStatus(args, cwd, makeStateDirs(t, PLUGIN).env);

    assert.equal(run.status, 2);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /^yapus delegator status: usage: [^\n]*\n$/u);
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
