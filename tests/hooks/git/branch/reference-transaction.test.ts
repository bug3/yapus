import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../hooks/shared/spawn/spawn-with-input.ts';
import { makeLinkedWorktree } from '../../../helpers/exclusion/make-linked-worktree.ts';
import { makeListingHome } from '../../../helpers/exclusion/make-listing-home.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { getGitEnv } from '../../../helpers/run-git.ts';
import { hasRef, makeBranchRepo } from './make-branch-repo.ts';
import { codexRuntime } from '../../../../hooks/shared/store/layout/machine-store.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const HOOK = join(ROOT, 'hooks', 'git', 'reference-transaction');
const SUBPROCESS_TIMEOUT_MS = 10000;
const BASH = execFileSync('/bin/sh', ['-c', 'command -v bash'], {
  encoding: 'utf8',
  timeout: SUBPROCESS_TIMEOUT_MS,
}).trim();
const EXECUTE_BITS = 0o111;
// A malformed line the branch check would refuse, so a pass shows Node never ran.
const MALFORMED_CREATION = '0000000000000000000000000000000000000000 x refs/heads/bad\n';
const AGENT: NodeJS.ProcessEnv = { CLAUDECODE: '1' };
const HUMAN: NodeJS.ProcessEnv = {};
// A branch name the branch check refuses, so its creation shows the check did not run.
const UNCHECKED_BRANCH = 'wip';
const OTHER_ROOT = '/nowhere/other';
const THREAD = 'thread-1';

interface HookRun {
  readonly state: string;
  readonly who: NodeJS.ProcessEnv;
  // One line that would create refs/heads/bad when left out.
  readonly updates?: string;
}

interface BranchRun {
  readonly directory: string;
  readonly roots: readonly string[];
}

test('lets a transaction through at a state other than prepared', (t) => {
  const hookRun = runHook(t, { state: 'preparing', who: AGENT });

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
});

test('lets a human\'s transaction through without the branch check', (t) => {
  const hookRun = runHook(t, { state: 'prepared', who: HUMAN });

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
});

test('passes an agent\'s possible branch creation to the branch check', (t) => {
  const hookRun = runHook(t, { state: 'prepared', who: AGENT });

  assert.equal(hookRun.status, 2);
  assert.match(hookRun.stderr, /^yapus branch: ref line 1 is not /);
});

// Git holds its locks while the hook reads, so a clone or a fetch of a
// repository with many tags waits for it.
test('lets an agent\'s transaction of 10000 tags through within the time limit', (t) => {
  const updates = Array(10000).keys().map((index) =>
    `${ '0'.repeat(40) } ${ '1'.repeat(40) } refs/tags/v${ String(index) }\n`).toArray().join('');
  const hookRun = runHook(t, { state: 'prepared', who: AGENT, updates });

  assert.deepEqual([hookRun.error, hookRun.status, hookRun.stderr], [undefined, 0, '']);
});

test('hands every line of a transaction with a branch among tags to the check', (t) => {
  const tag = `${ '0'.repeat(40) } ${ '1'.repeat(40) } refs/tags/v1\n`;
  const hookRun = runHook(t, {
    state: 'prepared', who: AGENT, updates: `${ tag }${ tag }${ MALFORMED_CREATION }`,
  });

  assert.equal(hookRun.status, 2);
  assert.match(hookRun.stderr, /^yapus branch: ref line 3 is not /);
});

test('lets an agent create a branch unchecked in a listed repository', (t) => {
  const repository = makeBranchRepo(t);

  const branchRun = runAgentBranch(t, {
    directory: repository, roots: [realpathSync(repository)],
  });

  assert.deepEqual([branchRun.status, branchRun.stderr], [0, '']);
  assert.equal(hasRef(repository, `refs/heads/${ UNCHECKED_BRANCH }`), true);
});

test('lets an agent create a branch unchecked in a listed repository\'s worktree', (t) => {
  const repository = makeBranchRepo(t);
  const worktree = makeLinkedWorktree(t, repository);

  const branchRun = runAgentBranch(t, {
    directory: worktree, roots: [realpathSync(repository)],
  });

  assert.deepEqual([branchRun.status, branchRun.stderr], [0, '']);
  assert.equal(hasRef(repository, `refs/heads/${ UNCHECKED_BRANCH }`), true);
});

test('refuses an agent branch in a repository the list does not hold', (t) => {
  const repository = makeBranchRepo(t);

  const branchRun = runAgentBranch(t, { directory: repository, roots: [OTHER_ROOT] });

  assert.notEqual(branchRun.status, 0);
  assert.match(branchRun.stderr, /^yapus branch: branch `wip` is not `<type>\/<slug>` /m);
  assert.equal(hasRef(repository, `refs/heads/${ UNCHECKED_BRANCH }`), false);
});

test('refuses a Codex branch whose thread\'s start folder is gone, naming it', (t) => {
  const repository = makeBranchRepo(t);
  const home = makeListingHome(t, [OTHER_ROOT]);
  const vanished = join(home, 'vanished');
  const stampDir = join(codexRuntime({ ...process.env, HOME: home }, THREAD), 'ordo');

  mkdirSync(stampDir, { recursive: true });
  writeFileSync(join(stampDir, 'active.json'), JSON.stringify({
    format: 1, initial: vanished, version: '1.0.0', epoch: 'epoch-1', turn: 'turn-1',
  }));

  // CLAUDECODE is cleared, since a Claude Code session running the tests sets it.
  const branchRun = spawnSync('git', ['branch', UNCHECKED_BRANCH], {
    cwd: repository,
    encoding: 'utf8',
    env: {
      ...getGitEnv(process.env), HOME: home, TMPDIR: home, CODEX_THREAD_ID: THREAD, CLAUDECODE: '',
    },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.notEqual(branchRun.status, 0);
  assert.equal(
    branchRun.stderr.split('\n')[0],
    `yapus branch: the start folder ${ vanished } of Codex thread ${ THREAD } is gone; the branch is refused, restore the folder or start a new Codex thread in this repository`,
  );
  assert.equal(hasRef(repository, `refs/heads/${ UNCHECKED_BRANCH }`), false);
});

test('is executable, since git skips a hook that is not', () => {
  assert.notEqual(statSync(HOOK).mode & EXECUTE_BITS, 0);
});

test('passes shellcheck with no findings', () => {
  const shellcheckRun = spawnSync('shellcheck', [HOOK], {
    encoding: 'utf8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([shellcheckRun.status, shellcheckRun.stdout], [0, '']);
});

// The hook run as git runs it, with the state and the ref lines; getGitEnv
// drops the caller's CLAUDECODE.
function runHook(t: TestContext, { state, who, updates = MALFORMED_CREATION }: HookRun) {
  const tempDir = makeTempDir(t);

  return spawnWithInput(BASH, [HOOK, state], {
    cwd: tempDir,
    encoding: 'utf8',
    input: updates,
    env: { ...getGitEnv(process.env), HOME: tempDir, TMPDIR: tempDir, ...who },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// A real git branch of UNCHECKED_BRANCH in directory through the hooks, as an
// agent, with a temporary HOME whose exclusion list holds roots.
function runAgentBranch(t: TestContext, { directory, roots }: BranchRun) {
  const home = makeListingHome(t, roots);

  return spawnSync('git', ['branch', UNCHECKED_BRANCH], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...getGitEnv(process.env), HOME: home, TMPDIR: home, ...AGENT },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
