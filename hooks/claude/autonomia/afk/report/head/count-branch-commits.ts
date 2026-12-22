import { runGit } from '../../../../../shared/git/run-git.ts';
import { toPlanId } from '../../../../shared/plans/read-plan-rows.ts';

// A branch whose commits since the handover count: its name as the head
// shows it, its tip, and the ref or commit its commits count from.
export interface CountedBranch {
  readonly name: string;
  readonly tip: string;
  readonly base: string;
}

// The commits on a plan's branches since the handover, each counted once: in
// all, and for each branch those that no branch before it holds.
export interface BranchCommits {
  readonly total: number;
  readonly counts: readonly { readonly name: string; readonly count: number }[];
}

// What the report already read: the branch counted first with its tip and
// base, when the report reads one; the names of the plan's other branches,
// in order, each counted when the repository holds it; the branch counted
// last, when the report reads one, whose name leads to no row branch, such as
// the work root's HEAD beside a branch checked out elsewhere; the ids of the
// plan's rows, as toPlanId gives them; the prefix of the restore point's refs
// and the commit HEAD named at the handover.
export interface PlanBranchReads {
  readonly first: CountedBranch | undefined;
  readonly names: readonly string[];
  readonly last: CountedBranch | undefined;
  readonly rowIds: readonly string[];
  readonly restorePrefix: string;
  readonly handoverCommit: string;
}

const BRANCHES = 'refs/heads/';
const HEADS = 'heads/';
const SUCCESS = 0;

// The commits on the plan's branches since the handover, the branches as
// listCountedBranches gives them. Every tip is read as a commit id once, and
// the counts read those ids. The total is git rev-list --count of every tip
// not held by any base, and each branch counts the commits of that set no tip
// before it holds, so a commit two branches share counts once. Git runs with
// env in root; a git command that fails throws; reads only.
export function countBranchCommits(
  root: string,
  reads: PlanBranchReads,
  env: NodeJS.ProcessEnv,
): BranchCommits {
  const git = (args: readonly string[]): string => runGitIn(root, args, env);
  const branches = listCountedBranches(root, reads, env);
  const bases = branches.map(({ base }) => base);
  const resolved = resolveTips(git, branches);
  const count = (revisions: readonly string[]): number =>
    Number(git(['rev-list', '--count', ...revisions, '--not', ...bases]));

  return {
    total: resolved.length === 0 ? 0 : count(resolved.map(({ id }) => id)),
    counts: resolved.map(({ name, id }, index) => ({
      name,
      count: count([id, ...resolved.slice(0, index).map((earlier) => `^${ earlier.id }`)]),
    })),
  };
}

// The plan's branches with their tips and bases: the first branch, then each
// named branch the repository holds, then each branch whose name is one of
// theirs followed by "-" and one of the plan's row ids, padded or not and in
// either case, such as feat/x-s03 for S3, in the order of git for-each-ref;
// another work's branch that only shares the name's start, such as
// feat/x-export, is not listed; then the last branch, unless a branch before
// it has its name. A branch counts from its copy under the restore point's
// refs when it has one, else from the handover commit, the first and the last
// branch from their own base. Git runs with env in root; a git command that
// fails throws; reads only.
export function listCountedBranches(
  root: string,
  reads: PlanBranchReads,
  env: NodeJS.ProcessEnv,
): CountedBranch[] {
  const git = (args: readonly string[]): string => runGitIn(root, args, env);
  const { first } = reads;
  const names = readNames(git, BRANCHES);
  const copies = new Set(readNames(git, `${ reads.restorePrefix }${ HEADS }`));
  const prefixes = [...(first === undefined ? [] : [first.name]), ...reads.names]
    .map((name) => `${ name }-`);
  const rowIds = new Set(reads.rowIds);
  const isRowBranch = (name: string): boolean => prefixes.some((prefix) => {
    const rest = name.startsWith(prefix) ? name.slice(prefix.length) : '';
    const id = toPlanId(rest.toUpperCase());

    return id !== undefined && rowIds.has(id);
  });
  const others = [
    ...reads.names.filter((name) => names.includes(name)),
    ...names.filter(isRowBranch),
  ].map((name) => ({
    name,
    tip: `${ BRANCHES }${ name }`,
    base: copies.has(name) ? `${ reads.restorePrefix }${ HEADS }${ name }` : reads.handoverCommit,
  }));
  const { last } = reads;

  return [
    ...(first === undefined ? [] : [first]),
    ...others,
    ...(last === undefined ? [] : [last]),
  ]
    .filter((branch, index, all) => all.findIndex(({ name }) => name === branch.name) === index);
}

// Each branch's name with the commit id of its tip, in order, all read by one
// git rev-parse, so every count reads the branches as they stood at one
// moment while a finisher may commit meanwhile; none for none.
function resolveTips(
  git: (args: readonly string[]) => string,
  branches: readonly CountedBranch[],
): readonly { readonly name: string; readonly id: string }[] {
  if (branches.length === 0) {
    return [];
  }

  const tips = branches.map(({ tip }) => tip);
  const ids = git(['rev-parse', ...tips]).split('\n');

  if (ids.length !== tips.length) {
    throw new Error(`git rev-parse ${ tips.join(' ') }: ${ String(ids.length) } ids`);
  }

  return branches.map(({ name }, index) => ({ name, id: ids[index] ?? '' }));
}

// The names after the prefix of the refs under it.
function readNames(git: (args: readonly string[]) => string, prefix: string): string[] {
  return git(['for-each-ref', '--format=%(refname)', prefix])
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.slice(prefix.length));
}

// The trimmed stdout of git run with args and env in root; any exit but 0
// throws.
function runGitIn(root: string, args: readonly string[], env: NodeJS.ProcessEnv): string {
  const run = runGit(args, root, env);

  if (run.status !== SUCCESS) {
    throw new Error(`git ${ args.join(' ') } in ${ root }: exit ${ String(run.status) }`);
  }

  return run.stdout.trim();
}
