import { existsSync } from 'node:fs';
import { type GitRun, runGit } from '../../../../../shared/git/run-git.ts';
import { isMasterPlan, readSubPlansSection } from '../../../plans/find-master-plan.ts';
import { getBoundPlan } from '../../finish/read-plan-criteria.ts';
import type { FinishList } from '../../state/finish-limits.ts';
import {
  type DefaultBranch,
  type DefaultReads,
  getDefaultBranch,
  isDefaultBranch,
} from '../../state/get-default-branches.ts';
import type { RunState } from '../../state/read-run-state.ts';

export type BranchPlace =
  | { readonly kind: 'root' } // checked out in the project root
  | { readonly kind: 'worktree'; readonly path: string } // in a linked worktree, absolute
  | { readonly kind: 'none' } // checked out nowhere
  | { readonly kind: 'locked'; readonly path: string }; // a locked worktree whose folder is gone

export interface SubPlanBranch {
  // The short name, as the Branch cell gives it.
  readonly name: string;
  readonly place: BranchPlace;
  // Every existing Sub-plans branch, listed or not, before this branch in the
  // wait sequence, the row order with each branch moved behind the branches
  // whose tips its tip holds, that shares with it a commit no default ref
  // holds and, unless one of the two is the handover's own (when the branch
  // checked out then is a Sub-plans branch: that branch, or one whose tip
  // then the handover commit holds and differs from), that the handover
  // commit does not hold; in that sequence; empty when none, and
  // always empty with no default branch.
  readonly waitsFor: readonly string[];
}

export type SubPlanBranches =
  // The run's plan is no master plan, or the run has none.
  | { readonly kind: 'single' }
  | {
    readonly kind: 'master';
    // The branches of the Sub-plans rows the run created or moved, none a
    // default branch, in the wait sequence, a merged branch first.
    readonly branches: readonly SubPlanBranch[];
    // The default branch a waiting branch merges; undefined when it cannot be
    // read, and then no branch waits.
    readonly defaultBranch: DefaultBranch | undefined;
  }
  // Reading them failed, for the cause: the report keeps the single-plan lines.
  | { readonly kind: 'unread'; readonly cause: string };

const TABLE_ROW = '|';
// The Branch column's header in lower case: plan-writer's text names the
// columns in lower case, and a table may capitalize them.
const BRANCH_COLUMN = 'branch';
// A cell's border: a pipe that no backslash escapes.
const CELL_BORDER = /(?<!\\)\|/u;
const CODE_SPAN = /`([^`]+)`/u;
// A Branch cell's first word, read when the cell holds no code span.
const FIRST_WORD = /^[^\s,]+/u;
const BRANCHES = 'refs/heads/';
const HEADS = 'heads/';
const ORIGIN = 'refs/remotes/origin/';
const WORKTREE_LINE = 'worktree ';
const BRANCH_LINE = `branch ${ BRANCHES }`;
// The line of a worktree whose directory is gone, alone or with a reason.
const PRUNABLE_LINE = 'prunable';
// The line of a locked worktree, alone or with a reason; git lists a locked
// worktree whose directory is gone as locked, never as prunable.
const LOCKED_LINE = 'locked';
const SUCCESS = 0;
const NOT_FOUND = 1;

// The Sub-plans branches a branch may wait for: those that exist and no
// default branch holds, in the order waits follow, and whether a commit the
// two branches of the pair hold is one they share for a wait.
interface Rows {
  readonly order: readonly string[];
  readonly isShared: (commit: string, pair: readonly string[]) => boolean;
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
// Sub-plans rows name, each the first code span of its Branch cell, else the
// cell's first word up to a space or a comma, that exist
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
  const planText = getBoundPlan(state, run.list)?.text;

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
  const unmerged = existing.filter((name) => !isMerged(`${ BRANCHES }${ name }`));
  const atHandover = unmerged.flatMap((name) => {
    const tip = copies.get(name);

    return tip === undefined ? [] : [[name, tip] as const];
  });
  const owners = getHandoverOwners(git, report, atHandover);
  const isShared = (commit: string, pair: readonly string[]): boolean => !isMerged(commit)
    && (pair.some((name) => owners.has(name)) || !isHeldBy(git, commit, report.handoverCommit));
  const rows = { order: getWaitOrder(git, unmerged), isShared };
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
      waitsFor: defaultBranch === undefined ? [] : findWaitsFor(git, name, rows),
    }));

  return { kind: 'master', branches: sortByWaiting(branches), defaultBranch };
}

// The first code span of the Branch cell of each row of the Sub-plans table,
// else the cell's first word, in row order, each once; none when the table
// has no Branch column. A word that names no branch, such as none, lists
// nothing once the caller keeps the branches that exist.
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
    const cell = cells[column] ?? '';
    const name = CODE_SPAN.exec(cell)?.[1] ?? FIRST_WORD.exec(cell)?.[0];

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

// The unmerged branches, given with their tips at the handover, whose commits
// the handover commit holds as their sub-plan's own: none when the branch
// checked out at the handover is no Sub-plans branch, so the handover commit
// counts for every pair; else that branch and each whose tip then the handover
// commit holds and differs from. A pair of other branches shares no commit the
// handover commit holds for a wait, since sub-plans cut from the branch the
// run started on all hold it. Limits accepted: a sibling cut before the
// handover at an earlier commit of the handover branch reads as beneath it,
// so the siblings cut later wait for it; and a Sub-plans branch beneath a
// starting branch that is no Sub-plans branch reads as part of the start, so
// a branch cut from that starting branch does not wait for it.
function getHandoverOwners(
  git: Git,
  report: ReportReads,
  atHandover: readonly (readonly [string, string])[],
): Set<string> {
  const isHandover = (name: string): boolean => `${ BRANCHES }${ name }` === report.handoverBranch;

  if (!atHandover.some(([name]) => isHandover(name))) {
    return new Set();
  }

  const owners = atHandover.filter(([name, tip]) => isHandover(name)
    || (tip !== report.handoverCommit && isHeldBy(git, tip, report.handoverCommit)));

  return new Set(owners.map(([name]) => name));
}

// Whether the commit is the ref's tip or before it.
function isHeldBy(git: Git, commit: string, ref: string): boolean {
  return git.read(['merge-base', '--is-ancestor', commit, ref]) !== undefined;
}

// Where each branch checked out in a worktree is: the project root for the
// root's own branch, else the absolute path of its linked worktree, unless
// that worktree's directory is gone: nowhere then, or the locked worktree's
// path when a lock keeps its record. Reads whether each such directory exists.
function readPlaces(git: Git, rootBranch: string): Map<string, BranchPlace> {
  const worktrees = git.run(['worktree', 'list', '--porcelain']).split('\n\n').flatMap((block) => {
    const lines = block.split('\n');
    const path = lines.find((line) => line.startsWith(WORKTREE_LINE))?.slice(WORKTREE_LINE.length);
    const branch = lines.find((line) => line.startsWith(BRANCH_LINE))?.slice(BRANCH_LINE.length);
    const hasLine = (name: string): boolean =>
      lines.some((line) => line === name || line.startsWith(`${ name } `));

    if (path === undefined || branch === undefined || hasLine(PRUNABLE_LINE)) {
      return [];
    }

    const place: BranchPlace = hasLine(LOCKED_LINE) && !existsSync(path)
      ? { kind: 'locked', path }
      : { kind: 'worktree', path };

    return [[branch, place] as const];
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
  // The rows whose tip each row's tip holds, each pair read once.
  const held = new Map(unmerged.map((name) => [
    name,
    new Set(unmerged.filter((other) =>
      other !== name && isHeldBy(git, `${ BRANCHES }${ other }`, `${ BRANCHES }${ name }`))),
  ]));
  const isBuiltOn = (name: string, other: string): boolean =>
    held.get(name)?.has(other) === true && held.get(other)?.has(name) !== true;

  // Holding a tip that differs is a strict order, so a row is always ready.
  return unmerged.reduce<string[]>((order) => {
    const rest = unmerged.filter((name) => !order.includes(name));
    const next = rest.find((name) => !rest.some((other) => isBuiltOn(name, other))) ?? rest[0];

    return next === undefined ? order : [...order, next];
  }, []);
}

// Every row before the branch in the wait order that it shares a commit with,
// neither merged nor the handover's, which covers each row it was built on, in
// that order. None for a branch a default branch holds.
function findWaitsFor(git: Git, name: string, rows: Rows): string[] {
  const tip = `${ BRANCHES }${ name }`;

  return rows.order.slice(0, Math.max(0, rows.order.indexOf(name))).filter((other) => {
    const base = git.read(['merge-base', tip, `${ BRANCHES }${ other }`]);

    return base !== undefined && rows.isShared(base, [name, other]);
  });
}

// The branches with each after the listed branches it waits for, else in the
// order given. A branch waits only for those before it in the wait order, so
// no cycle forms and the first ready branch always exists.
function sortByWaiting(branches: readonly SubPlanBranch[]): SubPlanBranch[] {
  const listed = new Set(branches.map((branch) => branch.name));

  return branches.reduce<SubPlanBranch[]>((sorted) => {
    const rest = branches.filter((branch) => !sorted.includes(branch));
    const isReady = (branch: SubPlanBranch): boolean => branch.waitsFor.every((waited) =>
      !listed.has(waited) || sorted.some((done) => done.name === waited));
    const next = rest.find(isReady) ?? rest[0];

    return next === undefined ? sorted : [...sorted, next];
  }, []);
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
