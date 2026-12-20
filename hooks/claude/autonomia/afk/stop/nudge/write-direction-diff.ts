import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUN_FILES } from '../../../../../shared/afk/get-run-directory.ts';
import type { FinishList } from '../../../../../shared/afk/finish-limits.ts';
import { readRestorePoint } from '../../../../../shared/afk/restore/read-restore-point.ts';
import { hashText } from '../../../../../shared/files/hash-text.ts';
import { runGit } from '../../../../../shared/git/run-git.ts';
import {
  listDefaultBranches,
  readDefaults,
} from '../../../../shared/afk/state/get-default-branches.ts';
import type { RunState } from '../../../../shared/afk/state/read-run-state.ts';
import type { BoundPlan } from '../../finish/read-plan-criteria.ts';
import { getHandoverCommit } from '../../landing/get-handover-commit.ts';
import { getRunBranch } from '../../landing/get-run-branch.ts';
import { listMovedBranches } from '../../landing/list-moved-branches.ts';
import { getListDiff } from '../../record/judge/get-list-diff.ts';
import {
  choosePlanBranches,
  getRowIds,
  getWorkRootBase,
  isMovedRead,
} from '../../report/head/choose-plan-branches.ts';
import {
  type CountedBranch,
  listCountedBranches,
} from '../../report/head/count-branch-commits.ts';
import { getSubPlanBranches } from '../../report/sub-plans/get-sub-plan-branches.ts';
import { getRestorePointRef } from '../../restore-point/get-restore-point-ref.ts';

// What a direction review judges: the run's state, its finish list as it
// stands with its text, the text revision 0 keeps, undefined when none
// does, and the plan the run is bound to, undefined with none.
export interface DirectionDiffInput {
  readonly state: RunState;
  readonly list: FinishList;
  readonly text: string;
  readonly start: string | undefined;
  readonly plan: BoundPlan | undefined;
}

const COMMENT = '# ';
const NO_BRANCH = 'No branch of the plan moved since the handover.';
const SUCCESS = 0;

// Writes judge/<id>.diff of the direction review and gives its path and the
// hash of its text: as comment lines, for each of the plan's branches
// (listPlanBranches) that moved since its base, git log --format='%h %s'
// and git diff --stat from that base, then the unified diff of finish.json
// from revision 0's text, from nothing when no revision keeps one, to the
// text as it stands, with the goals as context. Git runs with env in the
// run's work root; a git command that fails, or a restore point that cannot
// be read, throws.
export function writeDirectionDiff(
  id: string,
  input: DirectionDiffInput,
  env: NodeJS.ProcessEnv,
): { readonly path: string; readonly hash: string } {
  const { runDirectory } = input.state;
  const lines = getBranchLines(input, env).map((line) => `${ COMMENT }${ line }\n`).join('');
  const diff = `${ lines }${ getListDiff(input.start, input.text) }`;
  const directory = join(runDirectory, RUN_FILES.judge);
  const path = join(directory, `${ id }.diff`);

  mkdirSync(directory, { recursive: true });
  writeFileSync(path, diff);

  return { path, hash: hashText(diff) };
}

// The log and the diff stat of each of the plan's branches that moved since
// its base, under a line that names it and its base; one line that says
// none moved otherwise.
function getBranchLines(input: DirectionDiffInput, env: NodeJS.ProcessEnv): string[] {
  const git = (args: readonly string[]): string => runGitIn(input.state.workRoot, args, env);
  const lines = listPlanBranches(input, git, env).flatMap(({ name, tip, base }) => {
    const log = git(['log', '--format=%h %s', `${ base }..${ tip }`]);

    if (log.trim() === '') {
      return [];
    }

    return [
      `${ name }, since ${ git(['rev-parse', '--short', base]).trim() }:`,
      ...toLines(log),
      ...toLines(git(['diff', '--stat', base, tip])),
    ];
  });

  return lines.length === 0 ? [NO_BRANCH] : lines;
}

// The plan's branches with their tips and bases, by the rules the report's
// head counts them by: those choosePlanBranches picks and listCountedBranches
// adds to them. With no plan bound, these are the landing branch and, beside
// a branch finish.json names elsewhere, the work root's HEAD, whose commits
// the head counts too; with a plan, also the Sub-plans branches, the branches
// named after a row id and the moved branches when isMovedRead holds.
function listPlanBranches(
  { state, list, plan }: DirectionDiffInput,
  git: (args: readonly string[]) => string,
  env: NodeJS.ProcessEnv,
): CountedBranch[] {
  const point = readRestorePoint(join(state.runDirectory, RUN_FILES.refs));
  const handoverCommit = getHandoverCommit(point);
  const restorePrefix = `${ getRestorePointRef(state.runId) }/`;
  const rootBranch = git(['branch', '--show-current']).trim();
  const landing = getRunBranch({ state, list, plan }, () => handoverCommit);
  const restoreRefs = toLines(git(['for-each-ref', '--format=%(refname)', restorePrefix]));
  const rootBase = getWorkRootBase(
    rootBranch,
    { restorePrefix, restoreRefs, commit: handoverCommit, branch: point.branch },
  );
  const handover = { restorePrefix, handoverCommit, rootBase };
  const reads = { landing, named: list.branch, rootBranch };

  if (plan === undefined) {
    const single = choosePlanBranches(
      { ...reads, subPlanNames: [], moved: [], rowIds: [] },
      handover,
    );

    return listCountedBranches(state.workRoot, single, env);
  }

  const defaults = readDefaults(state.workRoot, env);
  const defaultBranches = listDefaultBranches(defaults);
  const subPlans = getSubPlanBranches(
    { state, plan },
    {
      restorePrefix,
      handoverCommit,
      handoverBranch: point.branch,
      rootBranch,
      defaults,
      defaultBranches,
    },
    env,
  );
  const isMoved = isMovedRead({
    named: list.branch, planText: plan.text, rootBranch, defaultBranches,
  });
  const chosen = choosePlanBranches({
    ...reads,
    subPlanNames: subPlans.kind === 'master' ? subPlans.branches.map(({ name }) => name) : [],
    moved: isMoved
      ? listMovedBranches(state, { commit: handoverCommit, rootBranch }, env)
        .map(({ name }) => name)
      : [],
    rowIds: getRowIds(plan.text),
  }, handover);

  return listCountedBranches(state.workRoot, chosen, env);
}

function toLines(text: string): string[] {
  return text.split('\n').filter((line) => line.trim() !== '');
}

// The stdout of git run with args and env in root, its trailing newlines
// cut; any exit but 0 throws.
function runGitIn(root: string, args: readonly string[], env: NodeJS.ProcessEnv): string {
  const run = runGit(args, root, env);

  if (run.status !== SUCCESS) {
    throw new Error(`git ${ args.join(' ') } in ${ root }: exit ${ String(run.status) }`);
  }

  return run.stdout.trimEnd();
}
