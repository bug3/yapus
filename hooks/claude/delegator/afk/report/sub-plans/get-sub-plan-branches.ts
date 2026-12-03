import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../../../../shared/get-first-line.ts';
import { type GitRun, runGit } from '../../../../../shared/git/run-git.ts';
import { isMasterPlan, readSubPlansSection } from '../../../plans/find-master-plan.ts';
import { getPlansDirectory } from '../../../plans/get-plans-directory.ts';
import { getBoundPlan } from '../../finish/read-plan-criteria.ts';
import type { FinishList } from '../../state/finish-limits.ts';
import { getDefaultBranches, isDefaultBranch } from '../../state/get-default-branches.ts';
import type { RunState } from '../../state/read-run-state.ts';

export type BranchPlace =
  | { readonly kind: 'root' } // checked out in the project root
  | { readonly kind: 'worktree'; readonly path: string } // in a linked worktree, absolute
  | { readonly kind: 'none' }; // checked out nowhere

export interface SubPlanBranch {
  // The short name, as the Branch cell gives it.
  readonly name: string;
  readonly place: BranchPlace;
  // The nearest existing Sub-plans branch, listed or not, whose tip the
  // default branch does not hold and this tip holds; undefined when none.
  readonly waitsFor: string | undefined;
}

export type SubPlanBranches =
  // The run's plan is no master plan, or the run has none.
  | { readonly kind: 'single' }
  | {
    readonly kind: 'master';
    // The branches of the Sub-plans rows the run created or moved, none a
    // default branch, in waiting order, ties in row order.
    readonly branches: readonly SubPlanBranch[];
    // The default branch a waiting branch merges, a short name; undefined
    // when it cannot be read.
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
const ORIGIN_HEAD = `${ ORIGIN }HEAD`;
const WORKTREE_LINE = 'worktree ';
const BRANCH_LINE = `branch ${ BRANCHES }`;
// The default branch when neither the origin HEAD nor init.defaultBranch
// names one, in this order, when it exists.
const FALLBACK_DEFAULTS = ['main', 'master'] as const;
const SUCCESS = 0;
const NOT_FOUND = 1;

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
// restorePrefix. A plan.md that cannot be read otherwise, a git command that
// fails or an origin HEAD that points outside origin throws. Git runs with env
// in the project root; reads only.
export function getSubPlanBranches(
  run: { readonly state: RunState; readonly list: FinishList | undefined },
  restorePrefix: string,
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
  const copies = readRefs(git, `${ restorePrefix }${ HEADS }`);
  const defaultBranches = getDefaultBranches(state.projectRoot, env);
  const defaultBranch = getDefaultBranch(git, tips);
  const holders = getHolders(git, defaultBranch);
  const unmerged = existing.filter((name) =>
    !holders.some((holder) => isHeldBy(git, name, holder)));
  const places = readPlaces(git);
  // A tip equal to the branch's own is no earlier work, and waiting on it
  // would make the two wait for each other.
  const getCandidates = (name: string): string[] =>
    unmerged.filter((other) => tips.get(other) !== tips.get(name));
  const branches = existing
    .filter((name) => copies.get(name) !== tips.get(name))
    .filter((name) => !isDefaultBranch(defaultBranches, name))
    .map((name) => ({
      name,
      place: places.get(name) ?? { kind: 'none' },
      waitsFor: findWaitsFor(git, name, getCandidates(name)),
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

// The branch the origin HEAD names, since every ready command pushes to
// origin; else init.defaultBranch; else the first fallback that exists.
function getDefaultBranch(git: Git, tips: ReadonlyMap<string, string>): string | undefined {
  const target = git.read(['symbolic-ref', '--quiet', ORIGIN_HEAD]);

  if (target !== undefined) {
    if (!target.startsWith(ORIGIN) || target === ORIGIN) {
      throw new Error(`cannot read the default branch: ${ ORIGIN_HEAD } points to ${ target }`);
    }

    return target.slice(ORIGIN.length);
  }

  const configured = git.read(['config', '--get', 'init.defaultBranch']) ?? '';

  return configured === '' ? FALLBACK_DEFAULTS.find((name) => tips.has(name)) : configured;
}

// The refs whose tip makes a sub-plan branch merged: the default branch and
// its copy on origin, each when it exists.
function getHolders(git: Git, defaultBranch: string | undefined): string[] {
  if (defaultBranch === undefined) {
    return [];
  }

  return [`${ BRANCHES }${ defaultBranch }`, `${ ORIGIN }${ defaultBranch }`]
    .filter((ref) => git.read(['rev-parse', '--quiet', '--verify', ref]) !== undefined);
}

// Whether the tip of the branch, a short name, is the ref's tip or before it.
function isHeldBy(git: Git, name: string, ref: string): boolean {
  return git.read(['merge-base', '--is-ancestor', `${ BRANCHES }${ name }`, ref]) !== undefined;
}

// Where each branch checked out in a worktree is: the project root for the
// root's own branch, else the absolute path of its linked worktree.
function readPlaces(git: Git): Map<string, BranchPlace> {
  const rootBranch = git.run(['branch', '--show-current']);
  const places = new Map<string, BranchPlace>();
  let path = '';

  for (const line of git.run(['worktree', 'list', '--porcelain']).split('\n')) {
    if (line.startsWith(WORKTREE_LINE)) {
      path = line.slice(WORKTREE_LINE.length);
    } else if (line.startsWith(BRANCH_LINE)) {
      places.set(line.slice(BRANCH_LINE.length), { kind: 'worktree', path });
    }
  }

  if (rootBranch !== '') {
    places.set(rootBranch, { kind: 'root' });
  }

  return places;
}

// The nearest of the candidates whose tip the branch's tip holds, by the
// commits between the two, the first in row order on a tie.
function findWaitsFor(git: Git, name: string, candidates: readonly string[]): string | undefined {
  const held = candidates
    .filter((candidate) => isHeldBy(git, candidate, `${ BRANCHES }${ name }`))
    .map((candidate) => {
      const range = `${ BRANCHES }${ candidate }..${ BRANCHES }${ name }`;

      return { candidate, distance: Number(git.run(['rev-list', '--count', range])) };
    });

  // toSorted is stable, so a tie keeps row order.
  return held.toSorted((first, second) => first.distance - second.distance)[0]?.candidate;
}

// The branches with each after the listed branch it waits for, else in row
// order. A branch waits only for a tip its own tip holds and that differs from
// it, so no cycle forms and the first ready branch always exists.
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
