import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  readDecisionRows,
} from '../../../../../../hooks/claude/delegator/decisions/store/read-decision-rows.ts';
import {
  getSessionPath,
} from '../../../../../../hooks/claude/delegator/sessions/get-session-path.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const PROGRAM = 'claude/delegator/decisions/record';
const SUBPROCESS_TIMEOUT_MS = 10000;
const SESSION_ID = 'person-session';
const PROMPT = { time: '2026-12-01T09:00:00.000Z', prompt: 'Keep "the config" in JSON; $HOME' };
const DECIDE = [
  'decide',
  '--question', 'Which format?',
  '--choice', 'JSON',
  '--quote', '"the config" in JSON; $HOME',
];

interface Session {
  readonly recordDirectory: string;
  readonly dataDir: string;
  readonly projectRoot: string;
}

// A project whose session logged one prompt, a data dir and a record
// directory that does not exist yet, each in a temporary directory.
function makeSession(t: TestContext): Session {
  const projectRoot = makeTempDir(t);
  const path = getSessionPath(projectRoot, SESSION_ID, PROMPT.time);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ JSON.stringify(PROMPT) }\n`);

  return {
    recordDirectory: join(makeTempDir(t), 'decisions'),
    dataDir: makeTempDir(t),
    projectRoot,
  };
}

// The UTC month of the clock, as a month file names it.
function getMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

function runRecord(session: Session, args: readonly string[]): SpawnSyncReturns<string> {
  const { recordDirectory, dataDir, projectRoot } = session;

  return spawnSync(
    'bash',
    [RUN_SH, PROGRAM, recordDirectory, dataDir, SESSION_ID, projectRoot, ...args],
    { cwd: projectRoot, encoding: 'utf8', timeout: SUBPROCESS_TIMEOUT_MS },
  );
}

test('writes a typed row through the bash entry point and prints its id', (t) => {
  const session = makeSession(t);
  const before = getMonth();
  const recordRun = runRecord(session, DECIDE);
  const after = getMonth();
  const rules = join(dirname(session.recordDirectory), 'memory', 'rules');
  const [row] = readDecisionRows(session.recordDirectory).rows;
  const id = row?.id ?? '';

  // The row goes to the month file of the time the program wrote it, so a
  // test that crosses the end of a UTC month finds it in either month.
  assert.ok([`${ before }:1`, `${ after }:1`].includes(id));
  assert.deepEqual([recordRun.status, recordRun.stderr], [0, '']);
  assert.equal(
    recordRun.stdout,
    `recorded typed row ${ id }\nPropose a rule from this to the person now, for every `
      + `project in ${ rules }, since this project has no ${
        join(session.projectRoot, '.yapus', 'memory', 'rules') }, and write it there when the `
      + 'person accepts.\n',
  );
  assert.deepEqual(row, {
    id,
    n: 1,
    time: row?.time,
    project: session.projectRoot,
    session: SESSION_ID,
    kind: 'typed',
    question: 'Which format?',
    choice: 'JSON',
    quote: '"the config" in JSON; $HOME',
    quoteTime: PROMPT.time,
  });
});

test('exits 2 naming the missing quote and writes nothing', (t) => {
  const session = makeSession(t);
  const recordRun = runRecord(session, DECIDE.slice(0, -2));

  assert.deepEqual([recordRun.status, recordRun.stdout], [2, '']);
  assert.equal(
    recordRun.stderr,
    'yapus delegator decisions record: no --quote; quote the words of the person\'s line this '
      + 'row records, as typed\n',
  );
  assert.equal(existsSync(session.recordDirectory), false);
});

test('exits 2 with the usage for a record directory that is not absolute', (t) => {
  const session = makeSession(t);
  const recordRun = runRecord({ ...session, recordDirectory: 'decisions' }, DECIDE);

  assert.equal(recordRun.status, 2);
  assert.match(recordRun.stderr, /^yapus delegator decisions record: usage: /u);
});

test('exits 2 naming the cause for a quote the session\'s prompt log does not hold', (t) => {
  const session = makeSession(t);
  const recordRun = runRecord(session, [...DECIDE.slice(0, -1), 'in YAML']);

  assert.deepEqual([recordRun.status, recordRun.stdout], [2, '']);
  assert.match(recordRun.stderr, /holds the quote "in YAML"; quote the person's words as typed\n$/u);
  assert.equal(existsSync(session.recordDirectory), false);
});
