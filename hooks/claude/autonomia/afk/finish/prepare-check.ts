import { runGit } from '../../../../shared/git/run-git.ts';
import { readHandoverCommit } from '../landing/get-handover-commit.ts';
import { getRunBranch, type RunBranch } from '../landing/get-run-branch.ts';
import { readFinishList } from '../../../shared/afk/record/read-finish-list.ts';
import type { StoredRow } from '../../../shared/afk/record/read-run-rows.ts';
import type { FinishList } from '../../../../shared/afk/finish-limits.ts';
import { getTreeStamp } from '../../../../shared/afk/restore/get-tree-stamp.ts';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';
import { getFormRefusal } from './get-form-refusal.ts';
import { getBoundPlan } from './read-plan-criteria.ts';

// What a finish check of the run works from: why finish.json cannot be
// checked, or the list, the run's branch and the run's stamp.
export type PreparedCheck =
  | { readonly kind: 'refused'; readonly cause: string }
  | {
    readonly kind: 'ready';
    readonly list: FinishList;
    readonly branch: RunBranch;
    readonly stamp: string;
  };

const BRANCHES = 'refs/heads/';
const SUCCESS = 0;

// Prepares a finish check of the run on the rows of record.jsonl its caller
// read, in this order: refuses a finish.json that readFinishList refuses;
// reads, when the run names a plan, the plan it is bound to (getBoundPlan);
// refuses a list that getFormRefusal refuses; else finds the run's branch
// once with the bound plan (getRunBranch), which reads refs.json only when it
// needs the handover commit (readHandoverCommit), and takes the run's stamp
// (getRunStamp). A refusal writes nothing. A missing plan.md gives no
// criteria; a finish.json or plan.md that exists but cannot be read throws,
// and so do a refs.json that cannot be read or holds no restore point and a
// git command that fails.
export function prepareCheck(state: RunState, rows: readonly StoredRow[]): PreparedCheck {
  const { runDirectory, workRoot } = state;
  const read = readFinishList(runDirectory);

  if (read.kind === 'failure') {
    return { kind: 'refused', cause: read.reason };
  }

  const plan = getBoundPlan(state, read.list);
  const cause = getFormRefusal(read, rows, plan);

  if (cause !== undefined) {
    return { kind: 'refused', cause };
  }

  const branch = getRunBranch(
    { state, list: read.list, plan },
    () => readHandoverCommit(runDirectory),
  );

  return { kind: 'ready', list: read.list, branch, stamp: getRunStamp(workRoot, branch) };
}

// The stamp the Stop hook compares between stops: the work root's tree
// stamp, and for a branch elsewhere, after a space, the tree its review diff
// reads, the tree stamp of the worktree that has it checked out or the
// branch's tip commit, so work there changes the stamp too. A git command
// that fails throws.
function getRunStamp(workRoot: string, branch: RunBranch): string {
  const stamp = getTreeStamp(workRoot);

  if (branch.kind !== 'elsewhere') {
    return stamp;
  }

  const { name, place } = branch;
  const landing = place.kind === 'worktree'
    ? getTreeStamp(place.path)
    : getTip(workRoot, name);

  return `${ stamp } ${ landing }`;
}

// The commit refs/heads/<name> points to, read in workRoot.
function getTip(workRoot: string, name: string): string {
  const args = ['rev-parse', '--verify', `${ BRANCHES }${ name }`];
  const run = runGit(args, workRoot, process.env);

  if (run.status !== SUCCESS) {
    throw new Error(`git ${ args.join(' ') } in ${ workRoot }: exit ${ String(run.status) }`);
  }

  return run.stdout.trim();
}
