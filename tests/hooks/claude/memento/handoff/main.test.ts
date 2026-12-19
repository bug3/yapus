import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { continueWork } from '../../../../../hooks/shared/handoff/continue-work.ts';
import { projectIdentity } from '../../../../../hooks/shared/history/project-identity.ts';
import {
  listWork,
  type Work,
  workDirectory,
} from '../../../../../hooks/shared/history/work-record.ts';
import {
  getHarnessDirectory,
  getSessionPath,
} from '../../../../../hooks/shared/sessions/get-session-path.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeTempFiles } from '../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../helpers/run-git.ts';
import { machinePaths } from '../../../../helpers/store/machine-paths.ts';

const MAIN = join(
  import.meta.dirname, '..', '..', '..', '..', '..', 'hooks', 'claude', 'memento', 'handoff',
  'main.ts',
);
const SUBPROCESS_TIMEOUT_MS = 10000;
const WRITER = 'first';
const SESSION = 'second';
const TASK = 'ttl';
const MARKER = 'handoff.json';
const IO_ERROR = 'EIO: i/o error';

// A project with the task a Codex session checkpointed and released, and the
// environment a Claude session's handoff command runs with.
interface Handoff {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  // The directory of the session files in the state directory, which holds
  // the marker of an inherited budget.
  readonly markers: string;
  readonly task: Work;
  // The directory of the project's work records.
  readonly work: string;
}

test('removes the marker of the inherited budget when its work is released', (t) => {
  const handoff = makeHandoff(t);
  const claimed = runHandoff(handoff, ['claim', 'codex', WRITER, TASK]);
  const markers = readdirSync(handoff.markers);
  const released = runHandoff(handoff, ['release', handoff.task.id, '2']);

  assert.deepEqual([claimed.status, released.status, released.stderr], [0, 0, '']);
  assert.deepEqual([markers, readdirSync(handoff.markers)], [[MARKER], []]);
});

test('keeps the marker of the inherited budget when another work is released', (t) => {
  const handoff = makeHandoff(t);
  const claimed = runHandoff(handoff, ['claim', 'codex', WRITER, TASK]);

  writeLog(getHarnessDirectory(handoff.cwd, 'claude'), SESSION, { prompt: 'own' });

  const opened = runHandoff(handoff, ['checkpoint', 'own', '1', 'changed', 'test']);
  const own: unknown = JSON.parse(opened.stdout);

  assert.partialDeepStrictEqual(own, { generation: 1 });
  assert.ok(typeof own === 'object' && own !== null && 'id' in own && typeof own.id === 'string');

  const released = runHandoff(handoff, ['release', own.id, '1']);

  assert.deepEqual([claimed.status, released.status, released.stderr], [0, 0, '']);
  assert.deepEqual(readdirSync(handoff.markers), [MARKER]);
});

test('keeps a marker that cannot be read when another work is released', (t) => {
  const handoff = makeHandoff(t);

  mkdirSync(handoff.markers, { recursive: true });
  writeFileSync(join(handoff.markers, MARKER), '{');
  writeLog(getHarnessDirectory(handoff.cwd, 'claude'), SESSION, { prompt: 'own' });

  const opened = runHandoff(handoff, ['checkpoint', 'own', '1', 'changed', 'test']);
  const own: unknown = JSON.parse(opened.stdout);

  assert.ok(typeof own === 'object' && own !== null && 'id' in own && typeof own.id === 'string');

  const released = runHandoff(handoff, ['release', own.id, '1']);

  assert.deepEqual([released.status, released.stderr], [0, '']);
  assert.deepEqual(readdirSync(handoff.markers), [MARKER]);
});

test('removes the marker of a claim whose work record cannot be written', (t) => {
  const handoff = makeHandoff(t);
  const record = join(handoff.work, `${ handoff.task.id }.json`);
  const claimed = runHandoff(
    handoff,
    ['claim', 'codex', WRITER, TASK],
    ['--require', makeFailingCall(t, 'renameSync', record)],
  );

  assert.deepEqual(
    [claimed.status, claimed.stdout, claimed.stderr],
    [2, '', `Memento handoff failed. ${ IO_ERROR }\n`],
  );
  assert.deepEqual(readdirSync(handoff.markers), []);
});

test('keeps the marker of a claim that fails after its work record is written', (t) => {
  const handoff = makeHandoff(t);
  const claimed = runHandoff(
    handoff,
    ['claim', 'codex', WRITER, TASK],
    ['--require', makeFailingCall(t, 'rmdirSync', join(handoff.work, 'write.lock'))],
  );

  assert.deepEqual(
    [claimed.status, claimed.stdout, claimed.stderr],
    [2, '', `Memento handoff failed. ${ IO_ERROR }\n`],
  );
  assert.deepEqual(readdirSync(handoff.markers), [MARKER]);
});

function makeHandoff(t: TestContext): Handoff {
  const root = realpathSync(makeTempDir(t));
  const cwd = realpathSync(makeTempFiles(t, [{ path: 'a.txt', text: 'a\n' }]));
  const config = join(root, 'claude');
  const env = {
    ...process.env,
    HOME: join(root, 'home'),
    CLAUDE_CONFIG_DIR: config,
    CLAUDE_PLUGIN_DATA: join(config, 'plugins', 'data', 'memento-inline'),
    CLAUDE_PROJECT_DIR: cwd,
  };
  const writer = { client: 'codex', session: WRITER, cwd, env, remaining: 1 } as const;

  runGit(['add', '--all'], cwd);
  runGit(['commit', '--quiet', '--message', 'start'], cwd);
  mkdirSync(env.HOME);
  writeLog(getHarnessDirectory(cwd, 'codex'), WRITER,
    { client: 'codex', session: WRITER, prompt: 'cache' });
  continueWork(writer, ['checkpoint', TASK, '1', 'changed', 'test']);

  const store = { base: join(env.HOME, '.yapus'), project: projectIdentity(cwd, env).id };
  const [task] = listWork(store);

  assert.ok(task !== undefined);
  continueWork(writer, ['release', task.id, '1']);

  return {
    cwd,
    env,
    markers: join(
      machinePaths({ home: env.HOME, configDirectory: config, origin: 'inline' }).claudeState,
      'sessions',
      SESSION,
      'memento',
    ),
    task,
    work: workDirectory(store),
  };
}

// A script for Node's --require, in a temporary directory, that makes the
// fs call whose last argument is the path throw, in the command that loads it:
// the rename that lands a file there, or the rmdir that removes a lock.
function makeFailingCall(t: TestContext, name: 'renameSync' | 'rmdirSync', path: string): string {
  const script = join(makeTempDir(t), 'fail-call.cjs');

  writeFileSync(script, [
    'const fs = require(\'node:fs\');',
    'const { syncBuiltinESMExports } = require(\'node:module\');',
    `const call = fs.${ name };`,
    `fs.${ name } = (...args) => {`,
    `  if (args.at(-1) === ${ JSON.stringify(path) }) {`,
    `    throw new Error(${ JSON.stringify(IO_ERROR) });`,
    '  }',
    '  return call(...args);',
    '};',
    'syncBuiltinESMExports();',
    '',
  ].join('\n'));

  return script;
}

// The session's log in a harness directory, whose first line is the typed prompt.
function writeLog(logs: string, name: string, fields: Readonly<Record<string, string>>): void {
  const time = new Date().toISOString();
  const path = getSessionPath(logs, name, time);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ JSON.stringify({ ...fields, time }) }\n`);
}

// The handoff command of the Claude session, as Memento's skill runs it, with
// the options given to Node before it.
function runHandoff(
  handoff: Handoff,
  args: readonly string[],
  nodeOptions: readonly string[] = [],
) {
  return spawnSync(process.execPath, [...nodeOptions, MAIN, SESSION, ...args], {
    cwd: handoff.cwd,
    encoding: 'utf8',
    env: handoff.env,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
