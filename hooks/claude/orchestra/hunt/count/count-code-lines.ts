import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { runGit } from '../../../../shared/git/run-git.ts';
import { getDefaultBranches } from '../../../shared/afk/state/get-default-branches.ts';

export type CodeLineCount =
  | { readonly kind: 'count'; readonly range: string; readonly lines: number }
  | { readonly kind: 'failure'; readonly detail: string };

// The paths whose lines are not counted: tests, snapshots and test data in
// the forms of several languages, markdown, JSON, the lockfiles a tool writes
// and the project's .yapus folder. A fixtures folder outside a test folder
// counts, since it can hold code.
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
  /(?:^|\/)__snapshots__\//u,
  /(?:^|\/)testdata\//u,
  /(?:^|\/)[^/]+\.lock$/u,
  /(?:^|\/)pnpm-lock\.yaml$/u,
  /(?:^|\/)go\.sum$/u,
];
// One record of git diff --numstat -z: "added TAB deleted TAB path NUL", or
// for a rename "added TAB deleted TAB NUL old NUL new NUL"; the path caught is
// the new one.
const NUMSTAT_RECORD = /([\d-]+)\t([\d-]+)\t(?:\0[^\0]*\0)?([^\0]*)\0/gu;
// The count numstat gives a binary file.
const BINARY = '-';
const SUCCESS = 0;
const NO_MERGE_BASE = 1;
const NOT_ANCESTOR = 1;
const REMOTE_HEADS = 'refs/remotes/*/HEAD';
// How a failure line that names a git call starts.
const GIT_CALL = 'git ';
// The next step of a based count on a tip that merged a default branch.
const RERUN_AFTER_MERGE = 'run the count with no base once the branch it was built on has merged';

// A change's tip and the branch it was built on, which the default branches
// do not hold yet.
export interface ChangeOnBase {
  readonly tip: string;
  readonly base: string;
}

// The lines added and deleted between the tip's nearest merge base with a
// default branch and the tip, in files that are not binary and whose path is
// not left out, with the range as two commit ids. A rename counts the lines
// it changes, under its new path. A tip that names no commit, no default
// branch, no shared history, a tip every related default branch already holds,
// a git exit or a git call that times out or cannot start is a failure, each
// with what to do next. Git runs with env. Reads the repository; writes
// nothing.
export function countCodeLines(
  projectRoot: string,
  tip: string,
  env: NodeJS.ProcessEnv,
): CodeLineCount {
  return countSafely({ projectRoot, env }, tip, undefined);
}

// The lines countCodeLines counts, from the merge base of the change's base
// and its tip to the tip instead. A tip or a base that names no commit, a base
// that shares no history with the tip or already holds it, a tip that holds a
// commit of a default branch the base lacks while that branch does not hold the
// tip, a default branch that cannot be read, a git exit or a git call that
// times out or cannot start is a failure, each with what to do next. A tip that
// merged a default branch and then landed on every default ref that holds the
// merged commits is not told from one that only landed, and counts them. Git
// runs with env. Reads the repository; writes nothing.
export function countCodeLinesFromBase(
  projectRoot: string,
  change: ChangeOnBase,
  env: NodeJS.ProcessEnv,
): CodeLineCount {
  return countSafely({ projectRoot, env }, change.tip, change.base);
}

// The count from the base given, or from the nearest default branch when
// none is given.
function countSafely(
  repository: Repository,
  tip: string,
  builtOn: string | undefined,
): CodeLineCount {
  const { projectRoot } = repository;

  try {
    return countRange(repository, tip, builtOn);
  } catch (error) {
    // runGit throws on a timeout, a spawn error or a kill, naming the git call.
    return { kind: 'failure', detail: `${ getFirstLine(error) }; ${ getRerun(projectRoot) }` };
  }
}

function countRange(
  repository: Repository,
  tip: string,
  builtOn: string | undefined,
): CodeLineCount {
  const { projectRoot, env } = repository;
  const tipId = readCommit(repository, tip);

  if (tipId === undefined) {
    return {
      kind: 'failure',
      detail: `${ tip } names no commit in ${ projectRoot }; run the count with the landing `
        + 'branch\'s tip',
    };
  }

  const base = builtOn === undefined
    ? findBase(repository, tip, tipId)
    : findBuiltOnBase(repository, { name: tip, id: tipId }, builtOn);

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
      detail: `no default branch in ${ projectRoot }: none of ${ names } exists; the person `
        + 'names it with git config init.defaultBranch',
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
    ? `${ tipId } shares no history with a default branch in ${ projectRoot }; run the count `
      + 'with the tip of a branch cut from a default branch'
    : `${ tip } is already on ${ holders } in ${ projectRoot }; run the count with the `
      + 'landing branch\'s tip before it lands';

  return { kind: 'failure', detail };
}

// The tip as the caller names it and its commit id.
interface Tip {
  readonly name: string;
  readonly id: string;
}

// The merge base of the tip and the branch the change was built on, for a
// change whose branch holds the commits of another branch the default
// branches do not hold yet.
function findBuiltOnBase(repository: Repository, tip: Tip, builtOn: string): Base {
  const place = ` in ${ repository.projectRoot }`;
  const builtOnId = readCommit(repository, builtOn);

  if (builtOnId === undefined) {
    return {
      kind: 'failure',
      detail: `${ builtOn } names no commit${ place }; run the count with a base that git branch `
        + 'lists',
    };
  }

  const measured = measureBase(repository, tip.id, { name: builtOn, id: builtOnId });

  switch (measured.kind) {
    case 'failure':
      return measured;
    case 'unrelated':
      return {
        kind: 'failure',
        detail: `${ tip.name } shares no history with ${ builtOn }${ place }; run the count with `
          + `no base, since the change was not built on ${ builtOn }`,
      };
    case 'base':
      return measured.id === tip.id
        ? {
          kind: 'failure',
          detail: `${ tip.name } is already on ${ builtOn }${ place }; run the count with a tip `
            + `that ${ builtOn } does not hold, the change's own branch`,
        }
        : findMergedDefault(repository, { tip, builtOn: { name: builtOn, id: builtOnId } })
          ?? { kind: 'base', id: measured.id };
  }
}

// A change's tip and the branch it was built on, each as named and by id.
interface TipOnBase {
  readonly tip: Tip;
  readonly builtOn: Tip;
}

interface Failure {
  readonly kind: 'failure';
  readonly detail: string;
}

// A failure when the tip holds a commit of a default ref that the branch it
// was built on lacks: the range from their merge base would then hold that
// ref's commits too, and no one range holds the change alone.
function findMergedDefault(repository: Repository, change: TipOnBase): Failure | undefined {
  const refs = listDefaultRefs(repository);

  if (refs.kind === 'failure') {
    return refs;
  }

  return refs.names
    .map((name) => checkDefaultRef(repository, change, name))
    .find((failure) => failure !== undefined);
}

// The failure findMergedDefault gives for one default ref, if any; a ref that
// does not exist, shares no history with the tip or already holds it gives
// none. A ref that holds the tip is left out as findBase leaves it out, since
// the change landing on it is the usual reason; a tip that merged that ref
// before it landed is then not caught.
function checkDefaultRef(
  repository: Repository,
  change: TipOnBase,
  name: string,
): Failure | undefined {
  const id = readCommit(repository, name);

  if (id === undefined) {
    return undefined;
  }

  const measured = measureBase(repository, change.tip.id, { name, id });

  switch (measured.kind) {
    case 'failure':
      return measured;
    case 'unrelated':
      return undefined;
    case 'base':
      return measured.id === change.tip.id ? undefined : checkHeld(repository, change, measured);
  }
}

// The merge base of the tip and a default ref, with that ref.
interface MergeBase {
  readonly ref: string;
  readonly id: string;
}

// A failure when the branch the change was built on lacks the merge base of
// the tip and a default ref, which git merge-base --is-ancestor answers with
// exit 1.
function checkHeld(
  repository: Repository,
  change: TipOnBase,
  mergeBase: MergeBase,
): Failure | undefined {
  const { projectRoot, env } = repository;
  const args = ['merge-base', '--is-ancestor', mergeBase.id, change.builtOn.id];
  const run = runGit(args, projectRoot, env);

  if (run.status === SUCCESS) {
    return undefined;
  }

  if (run.status !== NOT_ANCESTOR) {
    return { kind: 'failure', detail: describeExit(args, projectRoot, run.status) };
  }

  return {
    kind: 'failure',
    detail: `${ change.tip.name } holds commits of ${ mergeBase.ref } that `
      + `${ change.builtOn.name } lacks in ${ projectRoot }; ${ RERUN_AFTER_MERGE }`,
  };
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
    branches = getDefaultBranches(projectRoot, env);
  } catch (error) {
    const reason = getFirstLine(error);
    // A git call that failed is run again; a remote HEAD that points outside
    // its remote, the one line that names none, is repaired.
    const next = reason.startsWith(GIT_CALL)
      ? getRerun(projectRoot)
      : `the person repairs the default branch of ${ projectRoot }`;

    return { kind: 'failure', detail: `${ reason }; ${ next }` };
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
  return `git ${ args.join(' ') }: exit ${ String(status) }; ${ getRerun(projectRoot) }`;
}

// The next step of a failure line that names a git call.
function getRerun(projectRoot: string): string {
  return `the person runs that git command in ${ projectRoot } to see why`;
}
