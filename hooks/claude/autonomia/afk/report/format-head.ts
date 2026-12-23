import type { RunBranch } from '../landing/get-run-branch.ts';
import type { MovedBranch, MovedPlace } from '../landing/list-moved-branches.ts';
import {
  type DefaultBranch,
  isDefaultBranch,
} from '../../../shared/afk/state/get-default-branches.ts';
import { HOLD_CAUSE } from '../state/get-hold-refusal.ts';
import type { EndReason } from '../../../shared/afk/state/read-run-state.ts';
import type {
  AskRow,
  DecisionRow,
  DirectionRow,
  LimitRow,
  RefuseRow,
  SkipRow,
} from '../state/run-row-kinds.ts';
import { formatCode, toOneLine } from '../../../shared/afk/report/format-code.ts';
import {
  getReadyCommands,
  getSubPlanCommands,
  getUnlockCommand,
  type ReadyCommands,
} from './get-ready-commands.ts';
import type { Commit, MovedBranches, ReportFacts } from './get-report-facts.ts';
import { getRevisedNote } from './get-revised-note.ts';
import { OUTCOMES } from './read-finish-files.ts';
import type { ReportRow } from './read-report-rows.ts';
import type { SubPlanBranch } from './sub-plans/get-sub-plan-branches.ts';

// A run not yet ended, as the person reads it.
const RUNNING = 'running';

// What the first line says at a time limit, where the stop ends the run
// before any check.
const NO_FINAL_CHECK = 'no final check ran';

// The fraction of a second at the end of an ISO time, which the first line
// leaves out.
const FRACTION_OF_SECOND = /\.\d+Z$/u;

// A decision that followed no plan, project or past decision of the person,
// as the person reads it.
export const WITHOUT_PRECEDENT = 'without precedent';

// An ask that names no point of the agreement or line of the plan, as the
// person reads its source.
const OWN_FINDING = 'the run\'s own finding';

// How the person answers a decision by its number, in the run's session or a
// later one: the main agent records the answer through the decision record's
// confirm and correct.
const ANSWER_LINE = '- Answer by number: `<n> ok` confirms a decision, '
  + '`<n> -> <choice>` corrects it.';

// The line after the single-plan ready lines when the master plan's sub-plan
// branches could not be read, before its cause.
const UNREAD_LINE = '- Sub-plan branches: not read, ';

// The line of a master plan's head when the default branch could not be read,
// so a waiting branch would have none to merge and no wait is computed.
const NO_WAITS_LINE = '- Waits between sub-plan branches: not computed, '
  + 'the default branch could not be read.';

// The ready line of a branch whose name starts with "-", which git would read
// as an option however it is quoted.
const DASH_LINE = '- Push and pull request: none, the branch name starts with "-".';

// How the commits line names the work root's branch when HEAD is detached.
const DETACHED = 'HEAD';

// The line of the branches that moved since the handover, before its entries.
const MOVED_LINE = '- Branches moved since the handover, none named in finish.json: ';

// The line in place of the ready lines when the branch finish.json names
// could not be read, before and after its cause.
const UNREAD_LANDING_LINE = '- Branch finish.json names: not read, ';
const UNREAD_LANDING_TAIL = '; the fences were checked in the run\'s work tree alone.';

// The commits line before its counts when it counts every branch moved since
// the handover, as for a plan that names no branch.
const MOVED_COMMITS_LABEL = '- Commits on every branch moved since the handover, information '
  + 'only, each counted once, other work\'s commits included: ';

// The line in place of the moved branches' when they could not be read,
// before its cause.
const UNREAD_MOVED_LINE = '- Branches moved since the handover: not read, ';

// What the first line adds when a goal of the handover is not verified.
const NOT_VERIFIED = 'a goal of the handover is not verified';

// What the weekly limit line says of a limit no row of record.jsonl holds.
const NO_READING = 'no reading is recorded';

// The head of the report, at most 16 lines in a run on a single plan and at
// most 15 and one per sub-plan branch in a run on a master plan, one more per
// goal of the handover, one more when the run asked for a direction review,
// two more when the run left commits on a checked-out branch it does not list
// or name, and one more per ask it lists: the outcome with the finish check's
// counts first, with a note when a goal of the handover is not verified, then
// whether the goals are verified and each goal, the last direction row, the
// direction reviews, the launches by agent type and the weekly limit, then
// each listed ask with its items and question, then the counts of the
// sections, with how to answer the decisions when there is one, the held
// items of that check among them, the ready commands, the branches that moved
// when the report cannot tell the run's own, or for either a line that says
// why it was not read, the undo and the report's path. The session's last
// message holds it.
export function formatHead(facts: ReportFacts): string[] {
  const { rows } = facts.rows;
  const decisions = rows.filter((row) => row.kind === 'decision');
  const revisions = rows.filter((row) => row.kind === 'revision').length;
  const skipped = getSkippedSteps(rows).length;
  const held = getHeldCount(facts.finish.results);
  const backups = rows.filter((row) => row.kind === 'backup').length;
  const publicCount = decisions.filter((row) => row.publicInterface).length;
  const withoutPrecedent = decisions.filter((row) => isWithoutPrecedent(row)).length;

  return [
    getOutcomeLine(facts),
    getGoalCheckLine(facts),
    ...facts.goals.map((goal) => `- Goal ${ toOneLine(goal.id) }: ${ toOneLine(goal.text) }`),
    getDirectionLine(rows.filter((row) => row.kind === 'direction')),
    ...getDirectionReviewLines(facts),
    getLaunchLine(facts),
    getLimitLine(facts, rows.filter((row) => row.kind === 'limit')),
    ...facts.asks.map((ask) => `- Asked, ${ formatAskItems(ask) }: `
      + `${ toOneLine(ask.question) } (row ${ String(ask.n) }, ${ getAskSource(ask) })`),
    `- Finish list revisions after the first: ${ String(Math.max(0, revisions - 1)) }.`,
    `- Decisions taken in your place: ${ String(decisions.length) }, `
      + `${ String(publicCount) } changing a public interface, `
      + `${ String(withoutPrecedent) } ${ WITHOUT_PRECEDENT }.`,
    ...(decisions.length === 0 ? [] : [ANSWER_LINE]),
    `- Held items: ${ String(held) }. Skipped steps: ${ String(skipped) }. `
      + `Backups: ${ String(backups) }.`,
    `${ getCommitsLine(facts) } ${ getFenceCounts(facts) }`,
    ...(facts.rows.unread === 0
      ? []
      : [`- Unread lines of record.jsonl: ${ String(facts.rows.unread) }.`]),
    ...getReadyLines(facts),
    ...getMovedLines(facts.moved),
    ...getUnreadLines(facts),
    `- Undo: ${ formatCode(`/afk undo ${ facts.runName }`) }`,
    `- Report: ${ formatCode(facts.reportPath) }`,
  ];
}

// A decision the model took on its own recommendation, with no plan, project
// or past decision of the person behind it.
export function isWithoutPrecedent(row: DecisionRow): boolean {
  return row.source === 'recommendation';
}

// An ask's items, as the head and the report list them.
export function formatAskItems(ask: AskRow): string {
  return ask.items.map((item) => toOneLine(item)).join(', ');
}

// What leaves an asked step to the person, or that the run found it itself.
export function getAskSource(ask: AskRow): string {
  return ask.source ?? OWN_FINDING;
}

// The steps left for the person, as the head counts them and the report
// lists them: each step the guard skipped, and each it refused for the size
// of its copies, which the person may take; a refusal whose reason names a
// retry is a step for the run to retry, and is left out.
export function getSkippedSteps(rows: readonly ReportRow[]): (SkipRow | RefuseRow)[] {
  return rows.filter((row): row is SkipRow | RefuseRow =>
    row.kind === 'skip' || (row.kind === 'refuse' && row.cause === HOLD_CAUSE));
}

// Push and pull request on one line and merge on another, for after the
// checks pass, the push run from the work root when it is not the state root,
// since gh pr create opens the pull request of the branch checked out where it
// runs; none when no branch is checked out, when the run ended on the
// default branch, which a run is not to commit to, or when the branch name
// starts with "-". A run on a master plan gets the lines of its sub-plan
// branches instead, then those of the checked-out branch when the run left
// commits on it. A run whose finish.json names a branch outside its work
// root gets the lines of the checked-out branch alone, as when the work root
// has the named branch checked out, when the checked-out branch holds the
// named branch's tip and is not a default branch, since the run took the named
// branch's commits into it; else the lines of the named branch, then those of
// the checked-out branch when the run left commits of its own on it, which the
// named branch does not hold. A named branch git does not hold gets one line
// that says so, and one that could not be read one line that says why, with
// no command.
function getReadyLines(facts: ReportFacts): string[] {
  if (facts.subPlans.kind === 'master') {
    const { branches, defaultBranch } = facts.subPlans;

    return [
      ...getSubPlanLines(branches, defaultBranch, facts.workRoot),
      ...getCheckedOutLines(facts, branches),
    ];
  }

  const { landing } = facts;

  switch (landing.kind) {
    case 'missing':
      return [
        `- Push and pull request: none, finish.json names ${ formatCode(landing.name) }, `
          + 'a branch the repository does not hold.',
      ];
    case 'elsewhere':
      if (getTakenCommits(facts) !== undefined) {
        break;
      }

      return [
        ...getLandingLines(facts, landing),
        ...(facts.rootCommits.length === 0 ? [] : getRootBranchLines(facts)),
      ];
    case 'unread':
      return [`${ UNREAD_LANDING_LINE }${ toOneLine(landing.cause) }${ UNREAD_LANDING_TAIL }`];
    case 'work-root':
      break;
  }

  if (facts.branch === '') {
    return ['- Push and pull request: none, no branch is checked out.'];
  }

  if (isDefaultBranch(facts.defaultBranches, facts.branch)) {
    return ['- Push and pull request: none, the run ended on the default branch.'];
  }

  const commands = facts.workRoot === facts.projectRoot
    ? getReadyCommands(facts.branch)
    : getSubPlanCommands(
      { name: facts.branch, place: { kind: 'worktree', path: facts.workRoot }, waitsFor: [] },
      undefined,
      facts.workRoot,
    );

  if (commands === undefined) {
    return [DASH_LINE];
  }

  return getPushLines(commands);
}

// Whether the goals of the handover are verified, with the judge id of the
// review whose approval verifies them, or each cause that leaves them not
// verified.
function getGoalCheckLine(facts: ReportFacts): string {
  const check = facts.goalCheck;

  return check.kind === 'verified'
    ? '- Goals: the start check and every revision review have a verdict, the last an '
      + `APPROVE (${ check.last }).`
    : `- Goals not verified: ${ check.causes.join('; ') }.`;
}

// The count of the direction rows and the last one's stand, drift and next.
function getDirectionLine(rows: readonly DirectionRow[]): string {
  const last = rows.at(-1);

  if (last === undefined) {
    return '- Direction: no row.';
  }

  const count = `${ String(rows.length) } ${ rows.length === 1 ? 'row' : 'rows' }`;

  return `- Direction: ${ count }; the last, at ${ formatTime(last.time) }: `
    + `${ toOneLine(last.stand) }; drift: ${ toOneLine(last.drift) }; `
    + `next: ${ toOneLine(last.next) }.`;
}

// The count of the direction reviews the run asked for, of those with a
// verdict and of those with none, and those whose last verdict asks for
// rework; none without a review.
function getDirectionReviewLines(facts: ReportFacts): string[] {
  const { ids, answered, rework } = facts.directionReviews;

  return ids.length === 0
    ? []
    : [
      `- Direction reviews: ${ String(ids.length) } asked, ${ String(answered.length) } with a `
        + `verdict, ${ String(ids.length - answered.length) } with none; `
        + `REWORK in ${ formatIds(rework) }.`,
    ];
}

// The session's launches since the handover by agent type, the most launched
// first, a tie by name.
function getLaunchLine(facts: ReportFacts): string {
  const label = '- Launches by agent type since the handover: ';
  const { launches } = facts;

  if (launches.kind === 'unread') {
    return `${ label }not read, ${ toOneLine(launches.cause) }.`;
  }

  const counts = new Map<string, number>();

  for (const { agentType } of launches.launches) {
    counts.set(agentType, (counts.get(agentType) ?? 0) + 1);
  }

  const entries = [...counts]
    .toSorted(([firstType, first], [secondType, second]) =>
      (second === first ? firstType.localeCompare(secondType) : second - first))
    .map(([agentType, count]) => `${ String(count) } ${ toOneLine(agentType) }`);

  return `${ label }${ entries.length === 0 ? 'none' : entries.join(', ') }.`;
}

// The weekly limit's first reading at the start and its last at the end, each with its
// time and lines, or why it was not read: a run that has not ended has no end
// reading, and /afk off and /afk undo, which both give the end off, end a run
// without one.
function getLimitLine(facts: ReportFacts, rows: readonly LimitRow[]): string {
  const starts = rows.filter(({ phase }) => phase === 'start');
  // A later reading holds what the run has spent by then.
  const start = starts.find((row) => 'lines' in row) ?? starts.at(-1);
  const end = rows.findLast(({ phase }) => phase === 'end');
  const startPart = start === undefined
    ? `not read at the start: ${ NO_READING }`
    : formatReading(start, 'at the start');
  let endPart: string;

  if (end !== undefined) {
    endPart = formatReading(end, 'at the end');
  } else if (facts.endReason === 'off') {
    endPart = 'at the end, not read, since /afk off and /afk undo end a run without a reading';
  } else if (facts.hasEnded) {
    endPart = `not read at the end: ${ NO_READING }`;
  } else {
    endPart = 'the run has not ended';
  }

  return `- Weekly limit: ${ startPart }; ${ endPart }; other sessions spend it too.`;
}

// A limit row as "<when>, <time>, <lines>", or "not read <when>: <cause>".
function formatReading(row: LimitRow, when: string): string {
  if (!('lines' in row)) {
    return `not read ${ when }: ${ toOneLine(row.cause) }`;
  }

  const lines = row.lines.map((line) => toOneLine(line)).join(', ');

  return `${ when }, ${ formatTime(row.time) }, ${ lines }`;
}

// The commits line before the fences: in a run bound to a plan, the commits
// on the plan's branches, each counted once, in all and for each branch that
// adds any, the first listed with its own count and each later with the
// commits it adds; when the plan names no branch and the branches moved since
// the handover are counted, those of them that add any, labeled as every
// moved branch; in a run with no plan, the commits since the handover.
function getCommitsLine(facts: ReportFacts): string {
  const { planCommits } = facts;
  const planLabel = '- Commits on the plan\'s branches since the handover, information only, '
    + 'each counted once: ';
  let label = planLabel;

  switch (planCommits.kind) {
    case 'single':
      return `- Commits since the handover${ getCommitCounts(facts) }.`;
    case 'unread':
      return `${ planLabel }not read, ${ toOneLine(planCommits.cause) }.`;
    case 'moved-unread':
      return `${ MOVED_COMMITS_LABEL }not read, ${ toOneLine(planCommits.cause) }.`;
    case 'moved':
      label = MOVED_COMMITS_LABEL;
      break;
    case 'read':
      break;
  }

  const { total, counts } = planCommits.commits;

  if (total === 0) {
    return `${ label }none.`;
  }

  const listed = counts.filter(({ count }, index) =>
    (index === 0 && planCommits.kind === 'read') || count > 0);
  const branches = listed.map(({ name, count }, index) =>
    `${ formatCode(name) } ${ String(count) }${ index === 0 ? '' : ' more' }`);

  return `${ label }${ String(total) } in all; ${ branches.join(', ') }.`;
}

// Ids as the head lists them, none when there is none.
function formatIds(ids: readonly string[]): string {
  return ids.length === 0 ? 'none' : ids.join(', ');
}

// An ISO time without its fraction of a second.
function formatTime(time: string): string {
  return toOneLine(time).replace(FRACTION_OF_SECOND, 'Z');
}

// The words after "Commits since the handover": the count, after the name of
// the branch counted when it is not the work root's, then the count of the
// work root's own commits when that branch does not hold them all, the work
// root's branch named HEAD when it is detached; HEAD's count alone, as the
// work root's, when the run took the named branch's commits into it.
function getCommitCounts(facts: ReportFacts): string {
  const { landing, commits, rootCommits } = facts;
  const taken = getTakenCommits(facts);

  if (taken !== undefined) {
    return `: ${ String(taken.length) }`;
  }

  if (landing.kind !== 'elsewhere') {
    return `: ${ String(commits.length) }`;
  }

  const named = ` on ${ formatCode(landing.name) }: ${ String(commits.length) }`;
  const rootBranch = facts.branch === '' ? DETACHED : facts.branch;

  return rootCommits.length === 0
    ? named
    : `${ named }; on ${ formatCode(rootBranch) }: ${ String(rootCommits.length) }`;
}

// HEAD's commits since the handover when the run took the named branch's
// commits into the checked-out branch, which holds its tip and is not a
// default branch: the head and the report's list of commits then read as a
// work-root run's. Undefined otherwise.
export function getTakenCommits(facts: ReportFacts): readonly Commit[] | undefined {
  const { heldCommits, branch } = facts;

  return branch === '' || isDefaultBranch(facts.defaultBranches, branch)
    ? undefined
    : heldCommits;
}

// The push and merge lines of the named branch outside the work root, its
// push run where the branch is checked out, as a sub-plan branch's; none for
// a name that starts with "-", for a default branch, which a run is not to
// commit to, or for a locked worktree whose folder is gone, which no step
// reaches.
function getLandingLines(
  facts: ReportFacts,
  landing: Extract<RunBranch, { readonly kind: 'elsewhere' }>,
): string[] {
  const { name, place } = landing;

  if (name.startsWith('-')) {
    return [DASH_LINE];
  }

  if (isDefaultBranch(facts.defaultBranches, name)) {
    return [
      `- Push and pull request: none, finish.json names ${ formatCode(name) }, the default branch.`,
    ];
  }

  if (place.kind === 'locked') {
    return [
      `- Push and pull request: none, its worktree ${ formatCode(place.path) } is locked and its `
        + `folder is gone; run ${ formatCode(getUnlockCommand(place.path)) } first.`,
    ];
  }

  const commands = getSubPlanCommands({ name, place, waitsFor: [] }, undefined, facts.workRoot);

  return commands === undefined ? [DASH_LINE] : getPushLines(commands);
}

// The push and merge lines of the branch checked out in the run's work root,
// in a master plan's run that left commits on it; none for a listed sub-plan
// branch, which has its own line.
function getCheckedOutLines(facts: ReportFacts, branches: readonly SubPlanBranch[]): string[] {
  return facts.commits.length === 0 || branches.some((listed) => listed.name === facts.branch)
    ? []
    : getRootBranchLines(facts);
}

// The push and merge lines of the branch checked out in the run's work root,
// its push run from the root after a switch to it, since a line before it
// leaves the shell in a worktree or the root on another branch; none when no
// branch is checked out, for a default branch and for a name that starts
// with "-".
function getRootBranchLines(facts: ReportFacts): string[] {
  const { branch } = facts;

  if (branch === '' || isDefaultBranch(facts.defaultBranches, branch)) {
    return [];
  }

  const checkedOut = { name: branch, place: { kind: 'root' }, waitsFor: [] } as const;
  const commands = getSubPlanCommands(checkedOut, undefined, facts.workRoot);

  return commands === undefined ? [] : getPushLines(commands);
}

// The push and pull request line and the merge line of a branch's commands.
function getPushLines(commands: ReadyCommands): string[] {
  return [
    `- Push and pull request: ${ formatCode(commands.push) }`,
    `- Merge, once the checks pass: ${ formatCode(commands.merge) }`,
  ];
}

// The line of the branches that moved since the handover, each with its
// commits and its place, with no command, since the report cannot tell which
// is the run's; none when none is listed; the line that says why, the cause
// on one line, when they could not be read.
function getMovedLines(moved: MovedBranches): string[] {
  if (moved.kind === 'unread') {
    return [`${ UNREAD_MOVED_LINE }${ toOneLine(moved.cause) }.`];
  }

  const { branches } = moved;

  return branches.length === 0
    ? []
    : [`${ MOVED_LINE }${ branches.map((branch) => formatMoved(branch)).join('; ') }.`];
}

function formatMoved(branch: MovedBranch): string {
  const commits = `${ String(branch.commits) } ${ branch.commits === 1 ? 'commit' : 'commits' }`;

  return `${ formatCode(branch.name) }, ${ commits }, ${ getPlaceWords(branch.place) }`;
}

function getPlaceWords(place: MovedPlace): string {
  switch (place.kind) {
    case 'worktree':
      return `in ${ formatCode(place.path) }`;
    case 'none':
      return 'checked out nowhere';
    case 'locked':
      return `in the locked worktree ${ formatCode(place.path) }, whose folder is gone`;
  }
}

// The line that says why the sub-plan branches were not read, after the
// single-plan ready lines, the cause on one line, since it holds a path; none
// when they were read.
function getUnreadLines(facts: ReportFacts): string[] {
  return facts.subPlans.kind === 'unread'
    ? [`${ UNREAD_LINE }${ toOneLine(facts.subPlans.cause) }.`]
    : [];
}

// One push and pull request line per sub-plan branch, in waiting order, the
// line that says the waits were not computed when the default branch could
// not be read, then the merges in that order, since a waiting branch's pull
// request holds only its own commits once the branches it waits for have merged.
function getSubPlanLines(
  branches: readonly SubPlanBranch[],
  defaultBranch: DefaultBranch | undefined,
  workRoot: string,
): string[] {
  if (branches.length === 0) {
    return ['- Push and pull request: none, the run made no branch the master plan names.'];
  }

  const commands = branches.map((branch) =>
    getSubPlanCommands(branch, defaultBranch, workRoot));
  const merges = commands.flatMap((command) =>
    (command === undefined ? [] : [formatCode(command.merge)]));

  return [
    ...branches.map((branch, index) => getSubPlanLine(branch, commands[index], defaultBranch)),
    ...(defaultBranch === undefined ? [NO_WAITS_LINE] : []),
    ...(merges.length === 0
      ? []
      : [`- Merge in this order, each once its checks pass: ${ merges.join(', then ') }`]),
  ];
}

// The push and pull request line of a sub-plan branch, naming every branch it
// waits for, or why it has no command.
function getSubPlanLine(
  branch: SubPlanBranch,
  commands: ReadyCommands | undefined,
  defaultBranch: DefaultBranch | undefined,
): string {
  const after = branch.waitsFor.length === 0 ? '' : `, after ${ formatWaits(branch.waitsFor) }`;
  const label = `- Push and pull request, ${ formatCode(branch.name) }${ after }`;

  if (commands !== undefined) {
    return `${ label }: ${ getMergeFirst(branch, defaultBranch) }${ formatCode(commands.push) }`;
  }

  const { place } = branch;

  return place.kind === 'locked'
    ? `${ label }: none, its worktree ${ formatCode(place.path) } is locked and its folder is `
      + `gone; run ${ formatCode(getUnlockCommand(place.path)) } first.`
    : `${ label }: none, the branch name starts with "-".`;
}

// The step that tells the person to merge the default branch into a waiting
// branch before its push, when origin lacks that branch, so its command cannot
// fetch and merge it; empty otherwise.
function getMergeFirst(branch: SubPlanBranch, defaultBranch: DefaultBranch | undefined): string {
  return branch.waitsFor.length === 0 || defaultBranch === undefined || defaultBranch.isOnOrigin
    ? ''
    : `merge ${ formatCode(defaultBranch.name) } into it first, then `;
}

// The branches a branch waits for as a clause, each as code: "a merges",
// "a and b merge", "a, b and c merge".
function formatWaits(waitsFor: readonly string[]): string {
  const names = waitsFor.map((name) => formatCode(name));
  const [last = ''] = names.slice(-1);

  return names.length === 1
    ? `${ last } merges`
    : `${ names.slice(0, -1).join(', ') } and ${ last } merge`;
}

// The fences git shows a change under, of those checked, and those not
// checked since they name no path.
function getFenceCounts(facts: ReportFacts): string {
  if (facts.finish.list.kind === 'invalid') {
    return 'Fences: finish.json could not be read.';
  }

  const checked = facts.fences.filter((change) => change.kind === 'checked');
  const changed = checked.filter((change) => change.changed.length > 0).length;
  const unchecked = facts.fences.length - checked.length;
  const notChecked = unchecked === 0 ? '' : `, ${ String(unchecked) } not checked`;

  return `Fences where git shows a change: ${ String(changed) } of `
    + `${ String(checked.length) } checked${ notChecked }.`;
}

// The run's id, its end, and the count of the last finish check's items by
// outcome, then that the person ended the run with /afk off or /afk undo,
// which both give the end off, and that a goal of the handover is not
// verified.
function getOutcomeLine(facts: ReportFacts): string {
  const end = facts.endReason === undefined ? RUNNING : getEndWords(facts.endReason);
  const counts = facts.endReason === 'time-limit' ? getTimeLimitCounts(facts) : getCounts(facts);
  const isVerified = facts.goalCheck.kind === 'verified';

  if (facts.endReason === 'off') {
    const offNote = isVerified ? '' : `, and ${ NOT_VERIFIED }`;

    return `afk run ${ facts.runId }: ${ end }, ${ counts }; you ended the run with /afk off or `
      + `/afk undo${ offNote }.`;
  }

  const note = isVerified ? '' : `; ${ NOT_VERIFIED }`;

  return `afk run ${ facts.runId }: ${ end }, ${ counts }${ note }.`;
}

// The counts at a time limit, which runs no final check: the line says so and
// dates the last check by its start, without milliseconds; a run that never
// checked says only that.
function getTimeLimitCounts(facts: ReportFacts): string {
  const { results } = facts.finish;

  switch (results.kind) {
    case 'absent':
      return getCounts(facts);
    case 'invalid':
      return `${ NO_FINAL_CHECK }; ${ getCounts(facts) }`;

    case 'read': {
      const time = formatTime(results.value.checkedAt);

      return `${ NO_FINAL_CHECK }; the last check, at ${ time }, found ${ getCounts(facts) }`;
    }
  }
}

// How the person reads the end of a run.
function getEndWords(endReason: EndReason): string {
  switch (endReason) {
    case 'finished':
      return 'finished';
    case 'held':
      return 'held';
    case 'time-limit':
      return 'time limit';
    case 'off':
      return 'off';
  }
}

// The items the last finish check found held, as the first line counts them;
// none when no check has run or its file could not be read, which the first
// line says.
function getHeldCount(results: ReportFacts['finish']['results']): number {
  return results.kind === 'read'
    ? results.value.items.filter((item) => item.outcome === 'held').length
    : 0;
}

function getCounts(facts: ReportFacts): string {
  const { results } = facts.finish;

  switch (results.kind) {
    case 'absent':
      return 'no finish check has run';
    case 'invalid':
      return 'finish-results.json could not be read';

    case 'read': {
      const { items } = results.value;
      const counts = OUTCOMES
        .map((outcome) => ({
          outcome,
          count: items.filter((item) => item.outcome === outcome).length,
        }))
        .filter(({ count }) => count > 0)
        .map(({ outcome, count }) => `${ String(count) } ${ outcome }`);
      const text = counts.length === 0 ? '0' : counts.join(', ');

      return `${ text } of ${ String(items.length) } finish items${
        getRevisedNote(facts.rows.rows, results.value) }`;
    }
  }
}
