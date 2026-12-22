import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { makeCodex } from '../../../../../helpers/codex/make-codex.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const PROGRAM = 'claude/orchestra/hunt/count';
const SUBPROCESS_TIMEOUT_MS = 10000;
const SESSION_ID = 's1';
const BRANCH = 'feature';
const USAGE = 'yapus orchestra hunt count: usage: orchestra hunt count <dataDir> <sessionId> '
  + '<projectRoot> <tip> [<base>]; give a data dir, an id of letters, digits and hyphens, an '
  + 'absolute project path, the tip of the change and, when one is needed, the branch it was '
  + 'built on, and nothing else\n';

interface Change {
  readonly dataDir: string;
  readonly projectRoot: string;
  // The range from main to the branch, as the launch line names it.
  readonly range: string;
}

// A data dir and a repository whose branch feature adds a file of the given
// lines on top of main.
function makeChange(t: TestContext, lines: number): Change {
  const projectRoot = makeTempRepo(t);

  runGit(['symbolic-ref', 'HEAD', 'refs/heads/main'], projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'first'], projectRoot);
  runGit(['checkout', '--quiet', '-b', BRANCH], projectRoot);
  writeFileSync(join(projectRoot, 'a.ts'), 'line\n'.repeat(lines));
  runGit(['add', 'a.ts'], projectRoot);
  runGit(['commit', '--quiet', '--message', 'change'], projectRoot);

  const range = runGit(['rev-parse', 'main', BRANCH], projectRoot).trim().replace('\n', '..');

  return { dataDir: makeTempDir(t), projectRoot, range };
}

function writeSessionSwitch(dataDir: string, text: string): void {
  mkdirSync(join(dataDir, 'sessions', SESSION_ID, 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', SESSION_ID, 'orchestra', 'bug-hunt'), text);
}

function turnHybridOn(dataDir: string): void {
  writeFileSync(join(dataDir, 'sessions', SESSION_ID, 'orchestra', 'hybrid'), 'on');
}

function runCount(args: readonly string[], env = process.env): SpawnSyncReturns<string> {
  return spawnSync(
    'bash',
    [RUN_SH, PROGRAM, ...args],
    { env, encoding: 'utf8', timeout: SUBPROCESS_TIMEOUT_MS },
  );
}

function runOnChange(change: Change, bin = ''): SpawnSyncReturns<string> {
  const path = [bin, process.env.PATH].filter((part) => part !== '').join(':');
  const env = { ...process.env, PATH: path };

  return runCount([change.dataDir, SESSION_ID, change.projectRoot, BRANCH], env);
}

test('launches two bug-hunters without starting Codex with hybrid off', (t) => {
  const change = makeChange(t, 334);
  const { bin, log } = makeCodex(t);

  writeSessionSwitch(change.dataDir, 'on');

  const run = runOnChange(change, bin);

  assert.equal(readFileSync(log, 'utf8'), '');
  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.equal(
    run.stdout,
    `bug hunt: launch two orchestra:bug-hunter on ${ change.range } `
      + '(334 changed non-test code lines, over 333)\n',
  );
});

test('launches one bug-hunter and one ready Codex with the counted range in its brief', (t) => {
  const change = makeChange(t, 334);
  const { bin } = makeCodex(t);
  const path = join(HOOKS, 'claude/shared/hybrid/places/hunt.md');
  const brief = readFileSync(path, 'utf8').replace('{range}', change.range);

  writeSessionSwitch(change.dataDir, 'on');
  turnHybridOn(change.dataDir);

  const run = runOnChange(change, bin);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.equal(
    run.stdout,
    `bug hunt: launch one orchestra:bug-hunter and one orchestra:codex on ${ change.range } `
      + `(334 changed non-test code lines, over 333)\n${ brief }`,
  );
});

test('launches two bug-hunters and says why Codex cannot join', (t) => {
  const change = makeChange(t, 334);
  const { bin } = makeCodex(t, { account: 'signed-out' });

  writeSessionSwitch(change.dataDir, 'on');
  turnHybridOn(change.dataDir);

  const run = runOnChange(change, bin);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.equal(
    run.stdout,
    `bug hunt: launch two orchestra:bug-hunter on ${ change.range } `
      + '(334 changed non-test code lines, over 333)\n'
      + 'Codex does not join this hunt: Codex is not signed in; run codex login\n',
  );
});

test('prints the at-most line at 333 counted lines with the switch on', (t) => {
  const change = makeChange(t, 333);

  writeSessionSwitch(change.dataDir, 'on');

  const run = runOnChange(change);

  assert.deepEqual(
    [run.status, run.stdout, run.stderr],
    [0, 'bug hunt: none, 333 changed non-test code lines, at most 333\n', ''],
  );
});

test('prints the off line with its source when the switch is off by default', (t) => {
  const run = runOnChange(makeChange(t, 334));

  assert.deepEqual(
    [run.status, run.stdout, run.stderr],
    [0, 'bug hunt: none, the switch is off (default)\n', ''],
  );
});

test('prints the off line without reading git when the session switch is off', (t) => {
  const change = { dataDir: makeTempDir(t), projectRoot: makeTempDir(t), range: '' };
  const { bin, log } = makeCodex(t);

  writeSessionSwitch(change.dataDir, 'off');
  turnHybridOn(change.dataDir);

  const run = runOnChange(change, bin);

  assert.equal(readFileSync(log, 'utf8'), '');
  assert.deepEqual(
    [run.status, run.stdout, run.stderr],
    [0, 'bug hunt: none, the switch is off (session)\n', ''],
  );
});

test('exits 2 naming the switch file that holds neither on nor off', (t) => {
  const change = makeChange(t, 334);
  const path = join(change.dataDir, 'sessions', SESSION_ID, 'orchestra', 'bug-hunt');

  writeSessionSwitch(change.dataDir, 'yes');

  const run = runOnChange(change);

  assert.deepEqual([run.status, run.stdout], [2, '']);
  assert.equal(
    run.stderr,
    `yapus orchestra hunt count: ${ path } holds no bug hunt state; `
      + 'the person writes on or off there\n',
  );
});

test('exits 2 naming the switch file it cannot read', (t) => {
  const change = makeChange(t, 334);
  const path = join(change.dataDir, 'sessions', SESSION_ID, 'orchestra', 'bug-hunt');

  mkdirSync(path, { recursive: true });

  const run = runOnChange(change);

  assert.deepEqual([run.status, run.stdout], [2, '']);
  assert.ok(run.stderr.startsWith(`yapus orchestra hunt count: cannot read ${ path }: EISDIR`));
  assert.ok(run.stderr.endsWith('; the person replaces it with a file that holds on or off\n'));
});

test('exits 2 when git cannot resolve the tip', (t) => {
  const change = makeChange(t, 334);

  writeSessionSwitch(change.dataDir, 'on');

  const run = runCount([change.dataDir, SESSION_ID, change.projectRoot, 'nothing']);

  assert.deepEqual([run.status, run.stdout], [2, '']);
  assert.equal(
    run.stderr,
    `yapus orchestra hunt count: nothing names no commit in ${ change.projectRoot }; run the `
      + 'count with the landing branch\'s tip\n',
  );
});

test('exits 2 naming the default branch that already holds the tip', (t) => {
  const change = makeChange(t, 334);

  writeSessionSwitch(change.dataDir, 'on');
  runGit(['update-ref', 'refs/heads/main', BRANCH], change.projectRoot);

  const run = runOnChange(change);

  assert.deepEqual([run.status, run.stdout], [2, '']);
  assert.equal(
    run.stderr,
    `yapus orchestra hunt count: ${ BRANCH } is already on refs/heads/main in `
      + `${ change.projectRoot }; run the count with the landing branch's tip before it lands\n`,
  );
});

// later adds 5 lines on top of feature's 334, which main does not hold.
test('takes a base after the tip', (t) => {
  const change = makeChange(t, 334);

  writeSessionSwitch(change.dataDir, 'on');
  runGit(['checkout', '--quiet', '-b', 'later'], change.projectRoot);
  writeFileSync(join(change.projectRoot, 'b.ts'), 'line\n'.repeat(5));
  runGit(['add', 'b.ts'], change.projectRoot);
  runGit(['commit', '--quiet', '--message', 'later'], change.projectRoot);

  const run = runCount([change.dataDir, SESSION_ID, change.projectRoot, 'later', BRANCH]);

  assert.deepEqual(
    [run.status, run.stdout, run.stderr],
    [0, 'bug hunt: none, 5 changed non-test code lines, at most 333\n', ''],
  );
});

test('exits 2 with the usage on an empty base', (t) => {
  const run = runCount([makeTempDir(t), SESSION_ID, makeTempDir(t), BRANCH, '']);

  assert.deepEqual([run.status, run.stdout, run.stderr], [2, '', USAGE]);
});

test('exits 2 with the usage on a relative project path', (t) => {
  const run = runCount([makeTempDir(t), SESSION_ID, 'project', BRANCH]);

  assert.deepEqual([run.status, run.stdout, run.stderr], [2, '', USAGE]);
});

test('exits 2 with the usage on a missing tip', (t) => {
  const run = runCount([makeTempDir(t), SESSION_ID, makeTempDir(t)]);

  assert.deepEqual([run.status, run.stdout, run.stderr], [2, '', USAGE]);
});

test('exits 2 with the usage on an extra argument', (t) => {
  const run = runCount([makeTempDir(t), SESSION_ID, makeTempDir(t), BRANCH, 'main', 'more']);

  assert.deepEqual([run.status, run.stdout, run.stderr], [2, '', USAGE]);
});

test('exits 2 with the usage on a session id that is no safe file name', (t) => {
  const run = runCount([makeTempDir(t), '../s1', makeTempDir(t), BRANCH]);

  assert.deepEqual([run.status, run.stdout, run.stderr], [2, '', USAGE]);
});
