import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUN_FILES } from '../../../../../shared/afk/get-run-directory.ts';
import type { FinishList } from '../../../../../shared/afk/finish-limits.ts';
import { readRestorePoint } from '../../../../../shared/afk/restore/read-restore-point.ts';
import { hashText } from '../../../../../shared/files/hash-text.ts';
import { runGit } from '../../../../../shared/git/run-git.ts';
import {
  isDefaultBranch,
  listDefaultBranches,
  readDefaults,
} from '../../../../shared/afk/state/get-default-branches.ts';
import type { RunState } from '../../../../shared/afk/state/read-run-state.ts';
import { isMasterPlan } from '../../../plans/find-master-plan.ts';
import type { BoundPlan } from '../../finish/read-plan-criteria.ts';
import { getHandoverCommit } from '../../landing/get-handover-commit.ts';
import { getRunBranch } from '../../landing/get-run-branch.ts';
import { listMovedBranches } from '../../landing/list-moved-branches.ts';
import { getListDiff } from '../../record/judge/get-list-diff.ts';
import type { CountedBranch } from '../../report/head/count-branch-commits.ts';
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

const BRANCHES = 'refs/heads/';
const HEADS = 'heads/';
const DETACHED = 'HEAD';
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

// The plan's branches with their tips and bases, picked as the report's head
// picks those whose commits it counts (readPlanCommits in
// report/get-report-facts.ts and countBranchCommits). With no plan bound,
// the landing range alone, as the report counts it: the branch finish.json
// names from its base when it is elsewhere, else the work root's HEAD from
// its base. With a plan, first the landing branch, the branch finish.json
// names from its base when it is not the work root's, else the work root's
// HEAD, named HEAD when detached, from its base: the copy of its branch under
// the restore point when the run ended on a branch other than the one
// checked out at the handover that had a copy then, else the handover
// commit; then the Sub-plans branches the run made, or, when
// finish.json names no branch, no master plan is bound and the work root is
// on a default branch or detached, every branch moved since the handover;
// then each branch whose name is one of theirs followed by "-" and more. A
// branch after the first counts from its copy under the restore point's ref,
// else from the handover commit, and each counts once.
function listPlanBranches(
  { state, list, plan }: DirectionDiffInput,
  git: (args: readonly string[]) => string,
  env: NodeJS.ProcessEnv,
): CountedBranch[] {
  const point = readRestorePoint(join(state.runDirectory, RUN_FILES.refs));
  const handoverCommit = getHandoverCommit(point);
  const restorePrefix = `${ getRestorePointRef(state.runId) }/`;
  const rootBranch = git(['branch', '--show-current']).trim();
  const defaults = readDefaults(state.workRoot, env);
  const defaultBranches = listDefaultBranches(defaults);
  const landing = getRunBranch({ state, list, plan }, () => handoverCommit);
  const copies = new Set(readNames(git, `${ restorePrefix }${ HEADS }`));
  // The work root's base, as the report reads it: the copy of its branch under
  // the restore point when the run ended on a branch other than the one
  // checked out at the handover that had a copy then, so the commits it held
  // before the run are not counted; else the handover commit.
  const isOtherBranch = rootBranch !== '' && `${ BRANCHES }${ rootBranch }` !== point.branch;
  const rootBase = isOtherBranch && copies.has(rootBranch)
    ? `${ restorePrefix }${ HEADS }${ rootBranch }`
    : handoverCommit;
  const landingBranch: CountedBranch = landing.kind === 'elsewhere'
    ? { name: landing.name, tip: `${ BRANCHES }${ landing.name }`, base: landing.base }
    : { name: rootBranch === '' ? DETACHED : rootBranch, tip: DETACHED, base: rootBase };

  if (plan === undefined) {
    return [landingBranch];
  }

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
  const isMaster = plan.text !== undefined && isMasterPlan(plan.text);
  const isOnDefault = rootBranch === '' || isDefaultBranch(defaultBranches, rootBranch);
  const moved = list.branch !== undefined || isMaster || !isOnDefault
    ? []
    : listMovedBranches(state, { commit: handoverCommit, rootBranch }, env)
      .map(({ name }) => name);
  const subPlanNames = subPlans.kind === 'master' ? subPlans.branches.map(({ name }) => name) : [];
  const named = list.branch;
  const isNamedApart = named !== undefined && named !== rootBranch;
  const first = landing.kind === 'elsewhere' || !isNamedApart ? landingBranch : undefined;

  let names = subPlanNames;

  if (moved.length > 0) {
    names = moved;
  } else if (first === undefined && isNamedApart) {
    names = [named, ...subPlanNames];
  }

  const heads = readNames(git, BRANCHES);
  const prefixes = [...(first === undefined ? [] : [first.name]), ...names]
    .map((name) => `${ name }-`);
  const others = [
    ...names.filter((name) => heads.includes(name)),
    ...heads.filter((name) => prefixes.some((prefix) => name.startsWith(prefix))),
  ].map((name) => ({
    name,
    tip: `${ BRANCHES }${ name }`,
    base: copies.has(name) ? `${ restorePrefix }${ HEADS }${ name }` : handoverCommit,
  }));

  return [...(first === undefined ? [] : [first]), ...others]
    .filter((branch, index, all) => all.findIndex(({ name }) => name === branch.name) === index);
}

// The names after the prefix of the refs under it.
function readNames(git: (args: readonly string[]) => string, prefix: string): string[] {
  return toLines(git(['for-each-ref', '--format=%(refname)', prefix]))
    .map((line) => line.slice(prefix.length));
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
