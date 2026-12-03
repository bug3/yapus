import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../../../../shared/get-first-line.ts';
import { type GitRun, runGit } from '../../../../../shared/git/run-git.ts';
import { isMasterPlan, readSubPlansSection } from '../../../plans/find-master-plan.ts';
import { getPlansDirectory } from '../../../plans/get-plans-directory.ts';
import { getBoundPlan } from '../../finish/read-plan-criteria.ts';
import type { FinishList } from '../../state/finish-limits.ts';
import {
  type DefaultReads,
  getDefaultBranch,
  isDefaultBranch,
} from '../../state/get-default-branches.ts';
import type { RunState } from '../../state/read-run-state.ts';

export type BranchPlace =
  | { readonly kind: 'root' } // checked out in the project root
  | { readonly kind: 'worktree'; readonly path: string } // in a linked worktree, absolute
  | { readonly kind: 'none' }; // checked out nowhere

export interface SubPlanBranch {
  // The short name, as the Branch cell gives it.
  readonly name: string;
  readonly place: BranchPlace;
  // The nearest existing Sub-plans branch, listed or not, before this branch
  // in the wait sequence, the row order with each branch moved behind the
  // branches whose tips its tip holds, that shares with it a commit neither a
  // default ref nor the handover commit holds; undefined when none, and
  // always undefined with no default branch.
  readonly waitsFor: string | undefined;
}

export type SubPlanBranches =
  // The run's plan is no master plan, or the run has none.
  | { readonly kind: 'single' }
  | {
    readonly kind: 'master';
    // The branches of the Sub-plans rows the run created or moved, none a
    // default branch, in the wait sequence, a merged branch first.
    readonly branches: readonly SubPlanBranch[];
    // The default branch a waiting branch merges, a short name; undefined
    // when it cannot be read, and then no branch waits.
    readonly defaultBranch: string | undefined;
  };

const PLAN_FILE = 'plan.md';
const MISSING = 'ENOENT';
const TABLE_ROW = '|';
// The Branch column's header in lower case: plan-writer's text names the
// columns in lower case, and a table may capitalize them.
const BRANCH_COLUMN = 'branch';
// A cell's border: a pipe that no backslash escapes.
const CELL_BORDER = /(?<!\\)\|/u;
const CODE_SPAN = /`([^`]+)`/u;
const BRANCHES = 'refs/heads/';
const HEADS = 'heads/';
const ORIGIN = 'refs/remotes/origin/';
const WORKTREE_LINE = 'worktree ';
const BRANCH_LINE = `branch ${ BRANCHES }`;
// The line of a worktree whose directory is gone, alone or with a reason.
const PRUNABLE_LINE = 'prunable';
const SUCCESS = 0;
const NOT_FOUND = 1;

// The Sub-plans branches a branch may wait for: those that exist, in row
// order, those of them no default branch holds, in the order waits
// follow, and whether two branches that hold a commit share it for a wait.
interface Rows {
  readonly existing: readonly string[];
  readonly order: readonly string[];
  readonly isShared: (commit: string) => boolean;
}

// What the report already read: the prefix of the restore point's refs, the
// commit HEAD named at the handover and the branch checked out then, a full
// ref, undefined when HEAD was detached, the branch the project root has
// checked out, empty when HEAD is detached, what git says of the default
// branches, and the branches that count as the default, as full refs.
interface ReportReads {
  readonly restorePrefix: string;
  readonly handoverCommit: string;
  readonly handoverBranch: string | undefined;
  readonly rootBranch: string;
  readonly defaults: DefaultReads;
  readonly defaultBranches: readonly string[];
}

interface Git {
  // The trimmed stdout of git run with args; any exit but 0 throws.
  readonly run: (args: readonly string[]) => string;
  // The same, or undefined when git exits 1: what it reads is not there.
  readonly read: (args: readonly string[]) => string | undefined;
}

// The sub-plan branches of the run, given its state and its finish list,
// undefined when that cannot be read: single when the run is bound to no plan,
// by the finish check's rule, or its plan.md, under the project's plans
// directory, is missing or no master plan; else the branches the master plan's
// Sub-plans rows name, each the first code span of its Branch cell, that exist
// and that the run created or moved since its restore point, the refs under
// the report's restorePrefix. A plan.md that cannot be read otherwise, a git
// command that fails or an origin HEAD that points outside origin throws. Git
// runs with env in the project root; reads only.
export function getSubPlanBranches(
  run: { readonly state: RunState; readonly list: FinishList | undefined },
  report: ReportReads,
  env: NodeJS.ProcessEnv,
): SubPlanBranches {
  const { state } = run;
  const plan = getBoundPlan(state, run.list);
  const planText = plan === undefined
    ? undefined
    : readPlan(join(getPlansDirectory(state.projectRoot), plan, PLAN_FILE));

  if (planText === undefined || !isMasterPlan(planText)) {
    return { kind: 'single' };
  }

  const git = getGit(state.projectRoot, env);
  const tips = readRefs(git, BRANCHES);
  const existing = readBranchCells(planText).filter((name) => tips.has(name));
  const copies = readRefs(git, `${ report.restorePrefix }${ HEADS }`);
  const defaultBranch = getDefaultBranch(report.defaults);
  const holders = getHolders(git, report.defaultBranches);
  const isMerged = (commit: string): boolean =>
    holders.some((holder) => isHeldBy(git, commit, holder));
  const starts = getStarts(report, existing);
  const isShared = (commit: string): boolean =>
    !isMerged(commit) && !starts.some((start) => isHeldBy(git, commit, start));
  const unmerged = existing.filter((name) => !isMerged(`${ BRANCHES }${ name }`));
  const rows = { existing, order: getWaitOrder(git, unmerged), isShared };
  const places = readPlaces(git, report.rootBranch);
  // A merged branch is in no sequence, so it comes first; toSorted is stable.
  const branches = existing
    .filter((name) => copies.get(name) !== tips.get(name))
    .filter((name) => !isDefaultBranch(report.defaultBranches, name))
    .toSorted((first, second) => rows.order.indexOf(first) - rows.order.indexOf(second))
    .map((name) => ({
      name,
      place: places.get(name) ?? { kind: 'none' },
      // With no default branch a waiting command has none to merge, and the
      // default refs that tell a merged commit may all be missing.
      waitsFor: defaultBranch === undefined ? undefined : findWaitsFor(git, name, rows),
    }));

  return { kind: 'master', branches: sortByWaiting(branches), defaultBranch };
}

// The plan's text, or undefined when plan.md is missing.
function readPlan(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return undefined;
    }

    throw new Error(`cannot read ${ path }: ${ getFirstLine(error) }`, { cause: error });
  }
}

// The first code span of the Branch cell of each row of the Sub-plans table,
// in row order, each once; none when the table has no Branch column.
function readBranchCells(planText: string): string[] {
  const rows = readSubPlansSection(planText)
    .filter((line) => line.trimStart().startsWith(TABLE_ROW))
    .map(readCells);
  const [header = [], , ...body] = rows;
  const column = header.findIndex((cell) => cell.toLowerCase() === BRANCH_COLUMN);

  if (column === -1) {
    return [];
  }

  const names = body.flatMap((cells) => {
    const name = CODE_SPAN.exec(cells[column] ?? '')?.[1];

    return name === undefined ? [] : [name];
  });

  return [...new Set(names)];
}

function readCells(line: string): string[] {
  return line.trim().replace(/^\|/u, '').replace(/(?<!\\)\|$/u, '').split(CELL_BORDER)
    .map((cell) => cell.trim());
}

// The object each ref under the prefix names, by its name after the prefix.
function readRefs(git: Git, prefix: string): Map<string, string> {
  const lines = git.run(['for-each-ref', '--format=%(refname) %(objectname)', prefix]);

  return new Map(lines.split('\n').filter((line) => line !== '').map((line) => {
    const space = line.lastIndexOf(' ');

    return [line.slice(prefix.length, space), line.slice(space + 1)];
  }));
}

// The refs whose tip makes a commit merged: each default branch and its copy
// on origin, each once and when it exists, since sub-plans may be cut from a
// default branch other than the one a waiting branch merges.
function getHolders(git: Git, defaultBranches: readonly string[]): string[] {
  const refs = defaultBranches.flatMap((ref) =>
    [ref, `${ ORIGIN }${ ref.slice(BRANCHES.length) }`]);

  return [...new Set(refs)]
    .filter((ref) => git.read(['rev-parse', '--quiet', '--verify', ref]) !== undefined);
}

// The commits whose history sub-plan branches share with no wait: the
// handover commit, since sub-plans cut from the branch the run started on all
// hold it; none when that branch is a Sub-plans branch, whose commits are its
// sub-plan's own.
function getStarts(report: ReportReads, existing: readonly string[]): string[] {
  return existing.some((name) => `${ BRANCHES }${ name }` === report.handoverBranch)
    ? []
    : [report.handoverCommit];
}

// Whether the commit is the ref's tip or before it.
function isHeldBy(git: Git, commit: string, ref: string): boolean {
  return git.read(['merge-base', '--is-ancestor', commit, ref]) !== undefined;
}

// Where each branch checked out in a worktree is: the project root for the
// root's own branch, else the absolute path of its linked worktree, unless
// that worktree's directory is gone.
function readPlaces(git: Git, rootBranch: string): Map<string, BranchPlace> {
  const worktrees = git.run(['worktree', 'list', '--porcelain']).split('\n\n').flatMap((block) => {
    const lines = block.split('\n');
    const path = lines.find((line) => line.startsWith(WORKTREE_LINE))?.slice(WORKTREE_LINE.length);
    const branch = lines.find((line) => line.startsWith(BRANCH_LINE))?.slice(BRANCH_LINE.length);
    const isPrunable = lines.some((line) =>
      line === PRUNABLE_LINE || line.startsWith(`${ PRUNABLE_LINE } `));

    return path === undefined || branch === undefined || isPrunable
      ? []
      : [[branch, { kind: 'worktree', path }] as const];
  });
  const places = new Map<string, BranchPlace>(worktrees);

  if (rootBranch !== '') {
    places.set(rootBranch, { kind: 'root' });
  }

  return places;
}

// The unmerged rows in the order waits follow: row order, each after every
// row whose tip its own tip holds and differs from. Waits that only point
// back in one order form no cycle, which row order alone can make once a
// branch is built on a later row's branch.
function getWaitOrder(git: Git, unmerged: readonly string[]): string[] {
  const isBuiltOn = (name: string, other: string): boolean => {
    const tip = `${ BRANCHES }${ name }`;
    const otherTip = `${ BRANCHES }${ other }`;

    return isHeldBy(git, otherTip, tip) && !isHeldBy(git, tip, otherTip);
  };
  const order: string[] = [];
  const rest = [...unmerged];

  // Holding a tip that differs is a strict order, so a row is always ready.
  while (rest.length > 0) {
    const next = rest.findIndex((name) => !rest.some((other) => isBuiltOn(name, other)));

    order.push(...rest.splice(next, 1));
  }

  return order;
}

// The nearest of the rows before the branch in the wait order that it shares
// a commit with, neither merged nor the handover's, which covers the row it
// was built on; nearest by the commits from the merge base to the branch's tip,
// the first in row order on a tie. None for a branch a default branch holds.
function findWaitsFor(git: Git, name: string, rows: Rows): string | undefined {
  const tip = `${ BRANCHES }${ name }`;
  const before = new Set(rows.order.slice(0, Math.max(0, rows.order.indexOf(name))));
  const waited = rows.existing.filter((other) => before.has(other)).flatMap((other) => {
    const base = git.read(['merge-base', tip, `${ BRANCHES }${ other }`]);

    return base === undefined || !rows.isShared(base)
      ? []
      : [{ other, distance: Number(git.run(['rev-list', '--count', `${ base }..${ tip }`])) }];
  });

  // toSorted is stable, so a tie keeps row order.
  return waited.toSorted((first, second) => first.distance - second.distance)[0]?.other;
}

// The branches with each after the listed branch it waits for, else in the
// order given. A branch waits only for one before it in the wait order, so no
// cycle forms and the first ready branch always exists.
function sortByWaiting(branches: readonly SubPlanBranch[]): SubPlanBranch[] {
  const listed = new Set(branches.map((branch) => branch.name));
  const sorted: SubPlanBranch[] = [];
  const rest = [...branches];
  const isReady = (branch: SubPlanBranch): boolean => branch.waitsFor === undefined
    || !listed.has(branch.waitsFor)
    || sorted.some((done) => done.name === branch.waitsFor);

  while (rest.length > 0) {
    sorted.push(...rest.splice(Math.max(0, rest.findIndex(isReady)), 1));
  }

  return sorted;
}

// git in the project root with env less its GIT_* variables, as runGit runs
// it, so the machine's global and system config apply.
function getGit(projectRoot: string, env: NodeJS.ProcessEnv): Git {
  const spawn = (args: readonly string[]): GitRun => {
    const run = runGit(args, projectRoot, env);

    if (run.status !== SUCCESS && run.status !== NOT_FOUND) {
      throw getGitError(projectRoot, args, run.status);
    }

    return run;
  };

  return {
    run: (args) => {
      const run = spawn(args);

      if (run.status !== SUCCESS) {
        throw getGitError(projectRoot, args, run.status);
      }

      return run.stdout.trim();
    },
    read: (args) => {
      const run = spawn(args);

      return run.status === SUCCESS ? run.stdout.trim() : undefined;
    },
  };
}

function getGitError(projectRoot: string, args: readonly string[], status: number): Error {
  return new Error(`git ${ args.join(' ') } in ${ projectRoot }: exit ${ String(status) }`);
}
