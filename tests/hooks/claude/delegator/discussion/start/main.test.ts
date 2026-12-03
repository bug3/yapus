import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const PROGRAM = 'claude/delegator/discussion/start';
const SUBPROCESS_TIMEOUT_MS = 10000;
const SESSION_ID = 's1';
const RECORD_DIRECTORY = '/home/person/.claude/.yapus/decisions';
const USAGE = 'yapus delegator discussion start: usage: delegator discussion start <dataDir> '
  + '<sessionId> <projectRoot>; give a data dir, an id of letters, digits and hyphens and an '
  + 'absolute project path, and nothing else\n';
const NOT_GIVEN = 'the procedure of discussing a work is not given; fix that and run '
  + '/delegator:discussion again';

interface Session {
  readonly dataDir: string;
  readonly projectRoot: string;
}

function makeSession(t: TestContext): Session {
  return { dataDir: makeTempDir(t), projectRoot: makeTempDir(t) };
}

function writeRecordFile(dataDir: string): void {
  mkdirSync(join(dataDir, 'sessions'), { recursive: true });
  writeFileSync(
    join(dataDir, 'sessions', `${ SESSION_ID }.record.json`),
    `${ JSON.stringify({ recordDirectory: RECORD_DIRECTORY }) }\n`,
  );
}

function runStart(args: readonly string[]): SpawnSyncReturns<string> {
  return spawnSync(
    'bash',
    [RUN_SH, PROGRAM, ...args],
    { encoding: 'utf8', timeout: SUBPROCESS_TIMEOUT_MS },
  );
}

test('prints the procedure with the check and decide lines of the session', (t) => {
  const { dataDir, projectRoot } = makeSession(t);

  writeRecordFile(dataDir);

  const run = runStart([dataDir, SESSION_ID, projectRoot]);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.match(run.stdout, /^# Discussing a work\n/u);
  assert.ok(run.stdout.includes(
    `\`bash ${ RUN_SH } claude/delegator/discussion/check ${ projectRoot } ${ RECORD_DIRECTORY } `
      + '<topic>`',
  ));
  assert.ok(run.stdout.includes(
    `\`bash ${ RUN_SH } claude/delegator/decisions/record ${ RECORD_DIRECTORY } ${ dataDir } `
      + `${ SESSION_ID } ${ projectRoot } decide --question <q> --choice <c> --quote <line>\``,
  ));
  assert.match(run.stdout, /\n- return: When the person returns, and what they want to find then\.\n$/u);
});

test('prints the procedure with an empty record argument with no session file', (t) => {
  const { dataDir, projectRoot } = makeSession(t);
  const run = runStart([dataDir, SESSION_ID, projectRoot]);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.ok(
    run.stdout.includes(`claude/delegator/discussion/check ${ projectRoot } '' <topic>\``),
  );
});

test('writes nothing in the data dir', (t) => {
  const { dataDir, projectRoot } = makeSession(t);
  const run = runStart([dataDir, SESSION_ID, projectRoot]);

  assert.equal(run.status, 0);
  assert.deepEqual(readdirSync(dataDir), []);
});

for (const [name, args] of [
  ['no arguments', []],
  ['an empty data dir', ['', SESSION_ID, '/work']],
  ['a session id with a slash', ['/data', 'a/b', '/work']],
  ['a relative project path', ['/data', SESSION_ID, 'work']],
  ['no project path', ['/data', SESSION_ID]],
  ['an extra argument', ['/data', SESSION_ID, '/work', 'extra']],
] as const) {
  test(`exits 2 with the usage line for ${ name }`, () => {
    const run = runStart(args);

    assert.deepEqual([run.status, run.stdout, run.stderr], [2, '', USAGE]);
  });
}

test('exits 2 with one line when the project path holds a line break', (t) => {
  const run = runStart([makeTempDir(t), SESSION_ID, '/work\n/other']);

  assert.deepEqual(
    [run.status, run.stdout, run.stderr],
    [2, '', `yapus delegator discussion start: the project directory holds a line break; ${
      NOT_GIVEN }\n`],
  );
});
