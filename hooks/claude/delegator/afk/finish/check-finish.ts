import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runGit } from '../../../../shared/git/run-git.ts';
import { readHandoverCommit } from '../landing/get-handover-commit.ts';
import { getRunBranch, type RunBranch } from '../landing/get-run-branch.ts';
import { readFinishList } from '../record/read-finish-list.ts';
import { readRunRows } from '../record/read-run-rows.ts';
import type { FinishList, FinishResults, ItemResult } from '../state/finish-limits.ts';
import { getCallerGitEnv } from '../state/get-caller-git-env.ts';
import { RUN_FILES } from '../state/get-run-directory.ts';
import { getTreeStamp } from '../state/get-tree-stamp.ts';
import type { RunState } from '../state/read-run-state.ts';
import { getFormRefusal } from './get-form-refusal.ts';
import { getItemResult } from './get-item-result.ts';
import { getBoundPlan } from './read-plan-criteria.ts';
import { withFinishLock } from './with-finish-lock.ts';

const BRANCHES = 'refs/heads/';
const SUCCESS = 0;

// The finish check's answer: another check of the run ran past the wait,
// why finish.json cannot be checked, or the results it wrote, and whether
// every item passes or is held.
export type FinishCheck =
  | { readonly kind: 'busy' }
  | { readonly kind: 'refused'; readonly cause: string }
  | {
    readonly kind: 'checked';
    readonly list: FinishList;
    readonly results: FinishResults;
    readonly isDone: boolean;
  };

// Where and when a finish check runs: the plugin's data directory, for the
// Bash guard, the ISO time, and for a check that may give up, the time until
// which it waits for another check of the run, in epoch milliseconds.
export interface FinishContext {
  readonly dataDir: string;
  readonly time: string;
  readonly waitUntil?: number;
}

// Checks the run's finish.json in the context: refuses one whose form does not hold, writing
// nothing; else checks each item in order, each command judged by the guard
// and run in one environment, git's as the run sees it, each review on the
// run's branch, found once with the bound plan (getRunBranch), and writes
// finish-results.json with the run's stamp (getRunStamp) taken before the
// first item. One check of a run runs at a time, whether the finish program or the
// Stop hook starts it; a later one waits for the running one to end, then
// checks, or is busy once the context's waitUntil passes.
export async function checkFinish(state: RunState, context: FinishContext): Promise<FinishCheck> {
  const check = await withFinishLock(
    state.runDirectory,
    async () => checkList(state, context),
    context.waitUntil,
  );

  return check ?? { kind: 'busy' };
}

async function checkList(state: RunState, context: FinishContext): Promise<FinishCheck> {
  const { runDirectory, workRoot } = state;
  const { dataDir, time } = context;
  const read = readFinishList(runDirectory);

  if (read.kind === 'failure') {
    return { kind: 'refused', cause: read.reason };
  }

  const rows = readRunRows(runDirectory);
  const plan = getBoundPlan(state, read.list);
  const cause = getFormRefusal(read, rows, plan);

  if (cause !== undefined) {
    return { kind: 'refused', cause };
  }

  const branch = getRunBranch(
    { state, list: read.list, plan },
    () => readHandoverCommit(runDirectory),
  );
  const stamp = getRunStamp(workRoot, branch);
  const env = getCallerGitEnv(process.env);
  const items: ItemResult[] = [];

  for (const item of read.list.items) {
    items.push(await getItemResult(item, { state, rows, env, dataDir, branch }));
  }

  const results: FinishResults = { checkedAt: time, stamp, items };
  const path = join(runDirectory, RUN_FILES.results);

  writeFileSync(path, `${ JSON.stringify(results, undefined, 2) }\n`);

  return {
    kind: 'checked',
    list: read.list,
    results,
    isDone: items.every(({ outcome }) => outcome === 'pass' || outcome === 'held'),
  };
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
