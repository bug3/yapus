import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const PROGRAM = 'claude/contextus/discussion/start';
const SUBPROCESS_TIMEOUT_MS = 10000;
const SESSION_ID = 's1';
const PLUGIN = { plugin: 'contextus', origin: 'inline' } as const;
const RECORD_DIRECTORY = '/home/person/.claude/.yapus/decisions';
const USAGE = 'yapus contextus discussion start: usage: contextus discussion start <dataDir> '
  + '<sessionId> <projectRoot>; give a data dir, an id of letters, digits and hyphens and an '
  + 'absolute project path, and nothing else\n';
const NOT_GIVEN = 'the procedure of discussing a work is not given; fix that and run '
  + '/contextus:discussion again';

// The plugin data directory the skill passes, the state directory taken
// from it, the project and the environment of the session.
interface Session {
  readonly pluginDataDir: string;
  readonly dataDir: string;
  readonly projectRoot: string;
  readonly env: NodeJS.ProcessEnv;
}

function makeSession(t: TestContext): Session {
  const { pluginDataDir, stateDirectory, env } = makeStateDirs(t, PLUGIN);

  return { pluginDataDir, dataDir: stateDirectory, projectRoot: makeTempDir(t), env };
}

function writeRecordFile(dataDir: string): void {
  mkdirSync(join(dataDir, 'sessions', SESSION_ID, 'memento'), { recursive: true });
  writeFileSync(
    join(dataDir, 'sessions', SESSION_ID, 'memento', 'record.json'),
    `${ JSON.stringify({ recordDirectory: RECORD_DIRECTORY }) }\n`,
  );
}

function runStart(args: readonly string[], env: NodeJS.ProcessEnv): SpawnSyncReturns<string> {
  return spawnSync(
    'bash',
    [RUN_SH, PROGRAM, ...args],
    { encoding: 'utf8', env, timeout: SUBPROCESS_TIMEOUT_MS },
  );
}

test('prints the procedure with the check and agree lines of the session', (t) => {
  const { pluginDataDir, dataDir, projectRoot, env } = makeSession(t);

  writeRecordFile(dataDir);

  const run = runStart([pluginDataDir, SESSION_ID, projectRoot], env);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.match(run.stdout, /^# Discussing a work\n/u);
  assert.ok(run.stdout.includes(
    `\`bash ${ RUN_SH } claude/contextus/discussion/check ${ projectRoot } ${ RECORD_DIRECTORY } `
      + '<topic>`',
  ));
  assert.ok(run.stdout.includes(
    `\`bash ${ RUN_SH } claude/memento/decisions/record ${ RECORD_DIRECTORY } ${ dataDir } `
      + `${ SESSION_ID } ${ projectRoot } agree --choice <c> --answer <label>\``,
  ));
  assert.match(run.stdout, /\n- return: When the person returns, and what they want to find then\.\n$/u);
});

test('prints the procedure with an empty record argument with no session file', (t) => {
  const { pluginDataDir, projectRoot, env } = makeSession(t);
  const run = runStart([pluginDataDir, SESSION_ID, projectRoot], env);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.ok(
    run.stdout.includes(`claude/contextus/discussion/check ${ projectRoot } '' <topic>\``),
  );
});

test('writes nothing in the data dir', (t) => {
  const { pluginDataDir, dataDir, projectRoot, env } = makeSession(t);
  const run = runStart([pluginDataDir, SESSION_ID, projectRoot], env);

  assert.equal(run.status, 0);
  assert.deepEqual([readdirSync(pluginDataDir), existsSync(dataDir)], [[], false]);
});

test('exits 2 with one line naming a data dir that names no plugin', (t) => {
  const { env, projectRoot } = makeSession(t);
  const dataDir = makeTempDir(t);
  const run = runStart([dataDir, SESSION_ID, projectRoot], env);

  assert.deepEqual([run.status, run.stdout], [2, '']);
  assert.match(
    run.stderr,
    /^yapus contextus discussion start: the plugin data directory [^\n]* is not named /u,
  );
});

for (const [name, args] of [
  ['no arguments', []],
  ['an empty data dir', ['', SESSION_ID, '/work']],
  ['a session id with a slash', ['/data/contextus-inline', 'a/b', '/work']],
  ['a relative project path', ['/data/contextus-inline', SESSION_ID, 'work']],
  ['no project path', ['/data/contextus-inline', SESSION_ID]],
  ['an extra argument', ['/data/contextus-inline', SESSION_ID, '/work', 'extra']],
] as const) {
  test(`exits 2 with the usage line for ${ name }`, (t) => {
    const run = runStart(args, makeSession(t).env);

    assert.deepEqual([run.status, run.stdout, run.stderr], [2, '', USAGE]);
  });
}

test('exits 2 with one line when the project path holds a line break', (t) => {
  const { pluginDataDir, env } = makeSession(t);
  const run = runStart([pluginDataDir, SESSION_ID, '/work\n/other'], env);

  assert.deepEqual(
    [run.status, run.stdout, run.stderr],
    [2, '', `yapus contextus discussion start: the project directory holds a line break; ${
      NOT_GIVEN }\n`],
  );
});
