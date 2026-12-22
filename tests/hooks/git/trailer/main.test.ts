import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeListingHome } from '../../../helpers/exclusion/make-listing-home.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../helpers/make-temp-repo.ts';
import { getGitEnv } from '../../../helpers/run-git.ts';
import { codexRuntime } from '../../../../hooks/shared/store/layout/machine-store.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const MAIN = join(ROOT, 'hooks', 'git', 'trailer', 'main.ts');
const SUBPROCESS_TIMEOUT_MS = 10000;
const MESSAGE = 'feat(hooks): add a check\n';
const THREAD = 'thread-1';

test('exits 2 with one line for a missing message file', (t) => {
  const tempDir = makeTempDir(t);

  const hookRun = spawnSync(process.execPath, [MAIN, 'missing'], {
    cwd: tempDir,
    encoding: 'utf8',
    // git words its fatal line in the C locale; HOME keeps the machine's
    // exclusion list out.
    env: { ...getGitEnv(process.env), HOME: tempDir, LC_ALL: 'C' },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual(
    [hookRun.status, hookRun.stdout, hookRun.stderr],
    [
      2,
      '',
      "yapus trailer: git interpret-trailers failed: exit 128: fatal: could not read input file 'missing': No such file or directory; the commit is blocked, tell the person\n",
    ],
  );
});

test('leaves the message as it is in a listed repository', (t) => {
  const repository = makeTempRepo(t);
  const home = makeListingHome(t, [realpathSync(repository)]);
  const messageFile = join(home, 'COMMIT_EDITMSG');

  writeFileSync(messageFile, MESSAGE);

  const hookRun = spawnSync(process.execPath, [MAIN, messageFile], {
    cwd: repository,
    encoding: 'utf8',
    env: { ...getGitEnv(process.env), HOME: home },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual(
    [hookRun.status, hookRun.stdout, hookRun.stderr, readFileSync(messageFile, 'utf8')],
    [0, '', '', MESSAGE],
  );
});

test('refuses a Codex commit whose thread\'s start folder is gone, naming it', (t) => {
  const repository = makeTempRepo(t);
  const home = makeTempDir(t);
  const vanished = join(home, 'vanished');
  const messageFile = join(home, 'COMMIT_EDITMSG');

  writeStamp(home, JSON.stringify({
    format: 1, initial: vanished, version: '1.0.0', epoch: 'epoch-1', turn: 'turn-1',
  }));
  writeFileSync(messageFile, MESSAGE);

  const hookRun = runCodexHook(repository, home, messageFile);

  assert.deepEqual(
    [hookRun.status, hookRun.stdout, hookRun.stderr, readFileSync(messageFile, 'utf8')],
    [
      2,
      '',
      `yapus trailer: the start folder ${ vanished } of Codex thread ${ THREAD } is gone; the commit is blocked, restore the folder or start a new Codex thread in this repository\n`,
      MESSAGE,
    ],
  );
});

test('reports an unreadable Codex stamp as a crash that blocks the commit', (t) => {
  const repository = makeTempRepo(t);
  const home = makeTempDir(t);
  const messageFile = join(home, 'COMMIT_EDITMSG');

  writeStamp(home, '{');
  writeFileSync(messageFile, MESSAGE);

  const hookRun = runCodexHook(repository, home, messageFile);

  assert.equal(hookRun.status, 2);
  assert.match(hookRun.stderr, /^yapus trailer: crashed: .+; the commit is blocked, tell the person\n$/);
  assert.equal(readFileSync(messageFile, 'utf8'), MESSAGE);
});

// THREAD's ordo stamp under home, holding text.
function writeStamp(home: string, text: string): void {
  const stampDir = join(codexRuntime({ ...process.env, HOME: home }, THREAD), 'ordo');

  mkdirSync(stampDir, { recursive: true });
  writeFileSync(join(stampDir, 'active.json'), text);
}

// The hook run in repository as git runs it inside THREAD; CLAUDECODE is
// cleared, since a Claude Code session running the tests sets it.
function runCodexHook(repository: string, home: string, messageFile: string) {
  return spawnSync(process.execPath, [MAIN, messageFile], {
    cwd: repository,
    encoding: 'utf8',
    env: { ...getGitEnv(process.env), HOME: home, CODEX_THREAD_ID: THREAD, CLAUDECODE: '' },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
