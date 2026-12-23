import type { SpawnSyncReturns } from 'node:child_process';
import { spawnWithInput } from '../../spawn/spawn-with-input.ts';
import { getCallerGitEnv } from './get-caller-git-env.ts';
import { getIndexStamp, getTreeStamp } from './get-tree-stamp.ts';

const GIT_TIMEOUT_MS = 60000;
// One line of for-each-ref is about 100 bytes; this holds hundreds of
// thousands of branches and tags.
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const RECORDED_REFS = ['refs/heads', 'refs/tags'];
// git update-ref --stdin took 6.00 s to create 3,000 refs in one transaction
// and 1.51 s in transactions of 500 (git 2.56, one run each).
const REFS_PER_TRANSACTION = 500;
const CREATE = 'create ';
const DELETE = 'delete ';
const REFS_PREFIX = 'refs/';
const INDEX_MESSAGE = 'afk restore point: index';
const WORKING_TREE_MESSAGE = 'afk restore point: working tree';

// A state of the repository: the checked-out branch's ref (absent when HEAD
// is detached), the commit HEAD names (absent before the first commit), every
// value under refs/heads/ and refs/tags/, a commit of the index on HEAD and a
// commit of the working tree on the index commit.
export interface RestorePoint {
  readonly branch: string | undefined;
  readonly head: string | undefined;
  readonly refs: Readonly<Record<string, string>>;
  readonly index: string;
  readonly workingTree: string;
}

interface Git {
  // The trimmed stdout of git run with args, given input on stdin.
  readonly run: (args: readonly string[], input?: string) => string;
  // The same, or undefined when git exits 1 because what it reads is not there.
  readonly read: (args: readonly string[]) => string | undefined;
}

// Keep the original message when the caller saves only the logical Git tree.
export function indexMessage(digest?: string): string {
  return digest === undefined ? INDEX_MESSAGE : `${ INDEX_MESSAGE }\n\nIndex-SHA256: ${ digest }`;
}

// Records the repository's state under ref and returns it: ref/index and
// ref/working-tree hold the two commits, and ref/heads/<name> and
// ref/tags/<name> the value of each branch and tag, so git keeps every object
// the point names while a run deletes branches. The working tree commit holds
// the tree of the tree stamp: the index with every untracked file git does not
// ignore. The repository's index, working tree and own refs are left as they
// are. A git command that fails throws with git's first line, and the point
// gets no ref: see createRefs.
export function recordRestorePoint(
  projectRoot: string,
  ref: string,
  indexDigest?: string,
): RestorePoint {
  const git = getGit(projectRoot);
  const branch = git.read(['symbolic-ref', '--quiet', 'HEAD']);
  const head = git.read(['rev-parse', '--quiet', '--verify', 'HEAD^{commit}']);
  const refs = readRefs(git);
  const index = git.run(
    getCommitArgs(getIndexStamp(projectRoot), head, indexMessage(indexDigest)),
  );
  const workingTree = git.run(
    getCommitArgs(getTreeStamp(projectRoot), index, WORKING_TREE_MESSAGE),
  );

  const point = { branch, head, refs, index, workingTree };

  createRefs(git, getPointPairs(ref, point));

  return point;
}

// Deletes the refs recordRestorePoint created under ref for point in the
// repository of projectRoot, in transactions of REFS_PER_TRANSACTION, each
// only while it still names the object point gives it, so a ref another
// writer created under ref stays. A git command that fails throws with git's
// first line, and the transactions before it stay done.
export function removePointRefs(projectRoot: string, ref: string, point: RestorePoint): void {
  const git = getGit(projectRoot);
  const pairs = getPointPairs(ref, point);

  for (let start = 0; start < pairs.length; start += REFS_PER_TRANSACTION) {
    runTransaction(git, DELETE, pairs.slice(start, start + REFS_PER_TRANSACTION));
  }
}

// Deletes every ref under ref/ in the repository of projectRoot, the refs a
// restore point recordRestorePoint recorded under ref holds, in transactions
// of REFS_PER_TRANSACTION, each ref only while it still names the object it
// was listed with. A git command that fails throws with git's first line,
// and the transactions before it stay done.
export function removeRestorePoint(projectRoot: string, ref: string): void {
  const git = getGit(projectRoot);
  const pairs = git.run(['for-each-ref', '--format=%(refname) %(objectname)', `${ ref }/`])
    .split('\n')
    .filter((line) => line !== '');

  for (let start = 0; start < pairs.length; start += REFS_PER_TRANSACTION) {
    runTransaction(git, DELETE, pairs.slice(start, start + REFS_PER_TRANSACTION));
  }
}

// Creates each "<ref> <object>" pair in transactions of REFS_PER_TRANSACTION,
// each of which fails as a whole when one of its refs exists already. When a
// transaction fails, the refs the ones before it created are deleted and the
// error is thrown, so no ref is left; a deletion that fails throws its own
// error instead.
function createRefs(git: Git, pairs: readonly string[]): void {
  const transactions: string[][] = [];

  for (let start = 0; start < pairs.length; start += REFS_PER_TRANSACTION) {
    transactions.push(pairs.slice(start, start + REFS_PER_TRANSACTION));
  }

  const created: string[][] = [];

  try {
    for (const transaction of transactions) {
      runTransaction(git, CREATE, transaction);
      created.push(transaction);
    }
  } catch (error) {
    for (const transaction of created) {
      runTransaction(git, DELETE, transaction);
    }

    throw error;
  }
}

// The "<ref> <object>" pair of each ref the point holds under ref.
function getPointPairs(ref: string, point: RestorePoint): string[] {
  return [
    `${ ref }/index ${ point.index }`,
    `${ ref }/working-tree ${ point.workingTree }`,
    ...Object.entries(point.refs).map(([name, value]) =>
      `${ ref }/${ name.slice(REFS_PREFIX.length) } ${ value }`),
  ];
}

// Runs one update-ref transaction of the verb on each "<ref> <object>" pair;
// a deletion deletes the ref only while it still names the object.
function runTransaction(git: Git, verb: string, pairs: readonly string[]): void {
  git.run(['update-ref', '--stdin'], pairs.map((pair) => `${ verb }${ pair }\n`).join(''));
}

// Every ref under refs/heads/ and refs/tags/ with the object it names.
function readRefs(git: Git): Record<string, string> {
  const lines = git.run(['for-each-ref', '--format=%(refname) %(objectname)', ...RECORDED_REFS]);
  const pairs = lines.split('\n')
    .filter((line) => line !== '')
    .map((line): [string, string] => {
      const space = line.indexOf(' ');

      return [line.slice(0, space), line.slice(space + 1)];
    });

  return Object.fromEntries(pairs);
}

// The arguments of a commit of tree on parent, unsigned, since a signing
// prompt would wait for a person who is gone.
function getCommitArgs(tree: string, parent: string | undefined, message: string): string[] {
  const parents = parent === undefined ? [] : ['-p', parent];

  return ['commit-tree', '--no-gpg-sign', ...parents, '-m', message, tree];
}

// git in cwd in the environment getTreeStamp runs it in, so commit-tree takes
// the identity the person's own git commit takes.
function getGit(cwd: string): Git {
  const env = getCallerGitEnv(process.env);
  const spawn = (args: readonly string[], input?: string): SpawnSyncReturns<string> =>
    spawnWithInput('git', args, {
      cwd,
      encoding: 'utf8',
      env,
      input,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
    });

  return {
    run: (args, input) => checkRun(args, cwd, spawn(args, input)),
    read: (args) => {
      const run = spawn(args);

      return run.status === 1 ? undefined : checkRun(args, cwd, run);
    },
  };
}

function checkRun(args: readonly string[], cwd: string, run: SpawnSyncReturns<string>): string {
  const command = `git ${ args.join(' ') }`;

  if (run.error !== undefined) {
    throw new Error(`${ command }: ${ run.error.message }`);
  }

  if (run.status !== 0) {
    const cause = run.stderr.split('\n')[0] ?? '';
    const ending = run.signal ?? `exit ${ String(run.status) }`;

    throw new Error(`${ command } in ${ cwd }: ${ cause === '' ? ending : cause }`);
  }

  return run.stdout.trim();
}
