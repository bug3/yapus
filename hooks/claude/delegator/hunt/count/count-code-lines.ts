import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { runGit } from '../../../../shared/git/run-git.ts';
import { getDefaultBranches } from '../../afk/state/get-default-branches.ts';

export type CodeLineCount =
  | { readonly kind: 'count'; readonly range: string; readonly lines: number }
  | { readonly kind: 'failure'; readonly detail: string };

// The paths whose lines are not counted: tests in the forms of several
// languages, markdown, JSON and the project's .yapus folder.
const LEFT_OUT: readonly RegExp[] = [
  /(?:^|\/)tests?\//u,
  /\.test\.[a-z]+$/u,
  /\.md$/u,
  /\.json$/u,
  /^\.yapus\//u,
  /(?:^|\/)__tests__\//u,
  /(?:^|\/)spec\//u,
  /\.spec\.[a-z]+$/u,
  /_test\.[a-z]+$/u,
  /(?:^|\/)test_[^/]*\.py$/u,
];
// One record of git diff --numstat -z: "added TAB deleted TAB path NUL", or
// for a rename "added TAB deleted TAB NUL old NUL new NUL"; the path caught is
// the new one.
const NUMSTAT_RECORD = /([\d-]+)\t([\d-]+)\t(?:\0[^\0]*\0)?([^\0]*)\0/gu;
// The count numstat gives a binary file.
const BINARY = '-';
const SUCCESS = 0;
const NO_MERGE_BASE = 1;
const REMOTE_HEADS = 'refs/remotes/*/HEAD';

// The lines added and deleted between the tip's nearest merge base with a
// default branch and the tip, in files that are not binary and whose path is
// not left out, with the range as two commit ids. A rename counts the lines
// it changes, under its new path. A tip that names no commit, no default
// branch, no shared history, a tip every related default branch already holds
// or a git exit is a failure; a git call that times out or cannot start throws.
// Git runs with env. Reads the repository; writes nothing.
export function countCodeLines(
  projectRoot: string,
  tip: string,
  env: NodeJS.ProcessEnv,
): CodeLineCount {
  const repository = { projectRoot, env };
  const tipId = readCommit(repository, tip);

  if (tipId === undefined) {
    return { kind: 'failure', detail: `${ tip } names no commit in ${ projectRoot }` };
  }

  const base = findBase(repository, tip, tipId);

  if (base.kind === 'failure') {
    return base;
  }

  const range = `${ base.id }..${ tipId }`;
  const args = ['diff', '--numstat', '-z', '--find-renames', range];
  const diff = runGit(args, projectRoot, env);

  if (diff.status !== SUCCESS) {
    return { kind: 'failure', detail: describeExit(args, projectRoot, diff.status) };
  }

  return { kind: 'count', range, lines: sumLines(diff.stdout) };
}

// The project's repository and the environment git runs with there.
interface Repository {
  readonly projectRoot: string;
  readonly env: NodeJS.ProcessEnv;
}

type Base =
  | { readonly kind: 'base'; readonly id: string }
  | { readonly kind: 'failure'; readonly detail: string };

// The merge base nearest to the tip among the default branches and the
// remotes' HEADs that exist, so a change cut from one of them counts from
// where it left that one, not from where another, or a stale local copy,
// stands. A tie goes to the first in the order of the refs. A merge base that
// is the tip itself is left out: a default branch that already holds the tip
// is not where the change left it. A default ref that shares no history with
// the tip is no candidate.
function findBase(repository: Repository, tip: string, tipId: string): Base {
  const { projectRoot } = repository;
  const refs = listDefaultRefs(repository);

  if (refs.kind === 'failure') {
    return refs;
  }

  const commits = refs.names.flatMap((name) => {
    const id = readCommit(repository, name);

    return id === undefined ? [] : [{ name, id }];
  });

  if (commits.length === 0) {
    const names = refs.names.join(', ');

    return {
      kind: 'failure',
      detail: `no default branch in ${ projectRoot }: none of ${ names } exists`,
    };
  }

  const measured = commits.map((commit) => measureBase(repository, tipId, commit));
  const failure = measured.find((candidate) => candidate.kind === 'failure');

  if (failure !== undefined) {
    return failure;
  }

  const bases = measured.filter((candidate) => candidate.kind === 'base');
  const [nearest] = bases
    .filter((candidate) => candidate.id !== tipId)
    .toSorted((left, right) => left.distance - right.distance);

  if (nearest !== undefined) {
    return { kind: 'base', id: nearest.id };
  }

  // Every base left is the tip, so the refs of the bases are the ones that
  // hold it.
  const holders = bases.map((candidate) => candidate.ref).join(', ');
  const detail = bases.length === 0
    ? `${ tipId } shares no history with a default branch in ${ projectRoot }`
    : `${ tip } is already on ${ holders } in ${ projectRoot }; run the count with the `
      + 'landing branch\'s tip before it lands';

  return { kind: 'failure', detail };
}

type DefaultRefs =
  | { readonly kind: 'refs'; readonly names: readonly string[] }
  | { readonly kind: 'failure'; readonly detail: string };

// The default branches, then each remote's HEAD, which follows the remote's
// default branch where the local branch of that name can lag behind; each
// once, since a remote's HEAD also names its branch among the default ones.
function listDefaultRefs(repository: Repository): DefaultRefs {
  const { projectRoot, env } = repository;
  let branches: string[];

  try {
    branches = getDefaultBranches(projectRoot);
  } catch (error) {
    return { kind: 'failure', detail: getFirstLine(error) };
  }

  const args = ['for-each-ref', '--format=%(refname)', REMOTE_HEADS];
  const run = runGit(args, projectRoot, env);

  if (run.status !== SUCCESS) {
    return { kind: 'failure', detail: describeExit(args, projectRoot, run.status) };
  }

  const remoteHeads = run.stdout.split('\n').filter((line) => line !== '');

  return { kind: 'refs', names: [...new Set([...branches, ...remoteHeads])] };
}

// A default ref that exists, by its full name and its commit id.
interface DefaultCommit {
  readonly name: string;
  readonly id: string;
}

type MeasuredBase =
  | {
    readonly kind: 'base';
    readonly ref: string;
    readonly id: string;
    readonly distance: number;
  }
  | { readonly kind: 'unrelated' }
  | { readonly kind: 'failure'; readonly detail: string };

// The merge base of the tip and a default commit with its ref and the count of
// commits from it to the tip, or unrelated when the two share no history, which
// merge-base answers with exit 1.
function measureBase(
  repository: Repository,
  tipId: string,
  commit: DefaultCommit,
): MeasuredBase {
  const { projectRoot, env } = repository;
  const baseArgs = ['merge-base', tipId, commit.id];
  const base = runGit(baseArgs, projectRoot, env);

  if (base.status === NO_MERGE_BASE) {
    return { kind: 'unrelated' };
  }

  if (base.status !== SUCCESS) {
    return { kind: 'failure', detail: describeExit(baseArgs, projectRoot, base.status) };
  }

  const baseId = base.stdout.trim();
  const countArgs = ['rev-list', '--count', `${ baseId }..${ tipId }`];
  const count = runGit(countArgs, projectRoot, env);

  if (count.status !== SUCCESS) {
    return { kind: 'failure', detail: describeExit(countArgs, projectRoot, count.status) };
  }

  return {
    kind: 'base',
    ref: commit.name,
    id: baseId,
    distance: Number(count.stdout.trim()),
  };
}

// The commit id the name resolves to, or undefined when it names none. The
// name comes after --end-of-options, so a name that starts with a hyphen is
// never read as an option.
function readCommit(repository: Repository, name: string): string | undefined {
  const args = ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ name }^{commit}`];
  const run = runGit(args, repository.projectRoot, repository.env);

  return run.status === SUCCESS ? run.stdout.trim() : undefined;
}

// The sum over the numstat records whose file is counted.
function sumLines(numstat: string): number {
  return Array.from(numstat.matchAll(NUMSTAT_RECORD))
    .filter(([, added, , path = '']) => added !== BINARY && !isLeftOut(path))
    .reduce((sum, [, added, deleted]) => sum + Number(added) + Number(deleted), 0);
}

function isLeftOut(path: string): boolean {
  return LEFT_OUT.some((pattern) => pattern.test(path));
}

function describeExit(args: readonly string[], projectRoot: string, status: number): string {
  return `git ${ args.join(' ') } in ${ projectRoot }: exit ${ String(status) }`;
}
