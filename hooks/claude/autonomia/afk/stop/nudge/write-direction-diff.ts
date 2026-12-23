import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUN_FILES } from '../../../../../shared/afk/get-run-directory.ts';
import type { FinishList } from '../../../../../shared/afk/finish-limits.ts';
import type { StoredRow } from '../../../../shared/afk/record/read-run-rows.ts';
import { toOneLine } from '../../../../shared/afk/report/format-code.ts';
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
import { formatTimeLeft } from './format-time-left.ts';

// What a direction review judges: the run's state, its finish list as it
// stands with its text, the text revision 0 keeps, undefined when none
// does, the plan the run is bound to, undefined with none, the rows of its
// record and the ISO time the review is asked at.
export interface DirectionDiffInput {
  readonly state: RunState;
  readonly list: FinishList;
  readonly text: string;
  readonly start: string | undefined;
  readonly plan: BoundPlan | undefined;
  readonly rows: readonly StoredRow[];
  readonly time: string;
}

const COMMENT = '# ';
const NO_BRANCH = 'No branch of the plan moved since the handover.';
const NO_ROW = 'No direction row yet.';
const NOT_TOLD = 'not told';
// The record's rows are in UTC, so the commits beside them are too.
const UTC = { TZ: 'UTC' };
const LOG = ['log', '--date=format-local:%Y-%m-%dT%H:%M:%SZ', '--format=%h %cd %s'];
const SUCCESS = 0;

// Writes judge/<id>.diff of the direction review and gives its path and the
// hash of its text: as comment lines, the time the run has left, the main
// agent's direction rows (getRowLines) and, for each of the plan's branches
// (listPlanBranches) that moved since its base, git log with each commit's
// time and git diff --stat from that base, then the unified diff of finish.json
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
  const lines = [
    formatTimeLeft(input.state, input.time),
    ...getRowLines(input.rows),
    ...getBranchLines(input, env),
  ].map((line) => `${ COMMENT }${ line }\n`).join('');
  const diff = `${ lines }${ getListDiff(input.start, input.text) }`;
  const directory = join(runDirectory, RUN_FILES.judge);
  const path = join(directory, `${ id }.diff`);

  mkdirSync(directory, { recursive: true });
  writeFileSync(path, diff);

  return { path, hash: hashText(diff) };
}

// Each direction row by its time, with what it says the time went to, its
// drift and what it said comes next, which the times of the commits below can
// be held against; one line that says there is none otherwise.
function getRowLines(rows: readonly StoredRow[]): string[] {
  const lines = rows.filter(({ kind }) => kind === 'direction').map(({ fields }) => {
    const { time, spent = NOT_TOLD, drift, next } = fields;

    return toOneLine(`Direction row at ${ String(time) }: spent: ${ String(spent) }; `
      + `drift: ${ String(drift) }; next: ${ String(next) }`);
  });

  return lines.length === 0 ? [NO_ROW] : lines;
}

// The log and the diff stat of each of the plan's branches that moved since
// its base, under a line that names it and its base; one line that says
// none moved otherwise.
function getBranchLines(input: DirectionDiffInput, env: NodeJS.ProcessEnv): string[] {
  const git = (args: readonly string[]): string =>
    runGitIn(input.state.workRoot, args, { ...env, ...UTC });
  const lines = listPlanBranches(input, git, env).flatMap(({ name, tip, base }) => {
    const log = git([...LOG, `${ base }..${ tip }`]);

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
