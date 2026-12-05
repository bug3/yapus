import type { ReturnWords } from '../contract/read-return-words.ts';
import type { EndRow, LaunchRow, ReturnRow, Row } from '../record-agent-row.ts';
import { getCompletions, type Completion } from './get-completions.ts';

// How often a builder's or a finisher's work was sent back: their
// completions, and those that received a judge's verdict that return-words.json
// marks as rework. A return
// whose launch names a launcher lands on that launcher when it is a finisher,
// and on nothing else. A return whose launcher is no completed finisher (one
// still running, or cut off in the background and never resumed) lands on
// nothing. A return of a launch by the main agent at deep depth judges a whole
// plan and lands on nothing; one at another depth, or one whose launch row
// cannot be reached, lands on the builder that most recently returned before
// it in the same session, where each return row of a builder and its
// completion count as a return, when that return comes after every earlier
// review in the session, and on none otherwise: with no builder return since
// that review it judges the main agent's own edit. A review there is a return
// of a diff-reviewer or a plan-reviewer the main agent launched, at any depth,
// whose second line opens with a verdict word of return-words.json, except a
// /afk judge of a finish item, launched as `[standard] judge F<n>`. Only a
// finisher with an allowed diff-reviewer launch of its own counts, whatever
// kept the others from launching one, such as a slice that changed only files
// in the plan's directory. A plan
// review is a diff-reviewer completion of a deep launch by the main agent.
// A diff review of a sub-plan, whose deep description goes on with the
// sub-plan's id, lands on the latest builder of the same sub-plan the main
// agent launched before it, and is then no plan review; with no such builder
// it is a plan review when a finisher launch of the session not after it
// carries a slice of that sub-plan, and otherwise a quick sub-plan's review,
// which lands on nothing and is no plan review. Only launches after the range's start count:
// the latest plan-reviewer launch by the main agent with no sub-plan id, the
// review of a master plan or of a single plan, that comes first after a diff
// review of the same sub-plan id before this one that was not sent back,
// since each master plan's sub-plan ids start again at SP1 and a review that
// was not sent back ends its sub-plan; a master plan reviewed again while its
// sub-plan runs follows no such review and starts no range.
export interface Rework {
  readonly builders: number;
  readonly reworked: number;
  readonly finishers: number;
  readonly reworkedFinishers: number;
  readonly planReviews: number;
  readonly reworkedPlanReviews: number;
}

const BUILDER = 'delegator:builder';
const FINISHER = 'delegator:finisher';
const DIFF_REVIEWER = 'delegator:diff-reviewer';
const PLAN_REVIEWER = 'delegator:plan-reviewer';
const REVIEWERS: readonly string[] = [DIFF_REVIEWER, PLAN_REVIEWER];
const DEEP = '[deep]';
const FINISH_JUDGE = /^\[standard\] judge F\d+$/u;
const SUB_PLAN_ID = /^\[deep\] (SP\d+)(?=\s|$)/u;

// The launches a sub-plan's diff review is matched with: those of its
// session with its sub-plan id, after the time since names when it is set.
interface SubPlanRange {
  readonly review: LaunchRow;
  readonly subPlanId: string;
  readonly since: string | undefined;
}

// The rows of the agent record, the completions read from them and the
// agent ids of the returns sent back.
interface AgentRecord {
  readonly rows: readonly Row[];
  readonly completions: readonly Completion[];
  readonly sentBack: ReadonlySet<string | undefined>;
}

// How a diff review of a deep launch by the main agent counts.
type DeepReview =
  | { readonly kind: 'plan' }
  | { readonly kind: 'sub-plan-build'; readonly builders: readonly Completion[] }
  | { readonly kind: 'quick-sub-plan' };

export function getRework(rows: readonly Row[], words: ReturnWords): Rework {
  const completions = getCompletions(rows);
  const builders = completions.filter((completion) => completion.subject === BUILDER);
  const finishers = completions.filter((completion) => completion.subject === FINISHER
    && hasLaunchedReviewer(rows, completion.agentId));
  const judges = rows.filter((row) => isReworkReturn(row, words));
  const sentBack = new Set(judges.map((judge) => judge.agentId));
  const record = { rows, completions, sentBack };
  const landedOn = new Set(judges.flatMap((judge) => getLandedOn(record, judge, words) ?? []));
  const planReviews = completions.filter((completion) => completion.subject === DIFF_REVIEWER
    && isPlanReview(record, getLaunch(rows, completion.agentId)));

  return {
    builders: builders.length,
    reworked: builders.filter((builder) => landedOn.has(builder)).length,
    finishers: finishers.length,
    reworkedFinishers: finishers.filter((finisher) => landedOn.has(finisher)).length,
    planReviews: planReviews.length,
    reworkedPlanReviews: planReviews.filter((review) => sentBack.has(review.agentId)).length,
  };
}

function getLandedOn(
  record: AgentRecord,
  judge: ReturnRow,
  words: ReturnWords,
): Completion | undefined {
  const { rows, completions } = record;
  const launch = getLaunch(rows, judge.agentId);
  const callerId = launch?.callerId;

  if (launch !== undefined && isPlanLaunch(launch)) {
    return getDeepLandedOn(readDeepReview(record, launch), judge);
  }

  return callerId === undefined
    ? getMainLandedOn(record, judge, words)
    : completions.find((completion) =>
      completion.subject === FINISHER && completion.agentId === callerId);
}

// A background builder's completion is its last return, so each of its
// return rows counts as a return too.
function getMainLandedOn(
  record: AgentRecord,
  judge: ReturnRow,
  words: ReturnWords,
): Completion | undefined {
  const { rows, completions } = record;
  const builders = completions.filter((completion) => completion.subject === BUILDER);
  const returns = builders.flatMap((builder) => [builder, ...rows
    .filter((row) => row.hook === 'return' && row.agentId === builder.agentId)
    .map((row) => ({ ...builder, time: row.time }))]);
  const latest = getLatestBefore(returns, judge);
  const previous = rows.filter((row) => isMainReview(rows, row, words)
    && row.sessionId === judge.sessionId && row.time < judge.time);

  return latest !== undefined && previous.every((review) => latest.time > review.time)
    ? builders.find((builder) => builder.agentId === latest.agentId)
    : undefined;
}

function isMainReview(rows: readonly Row[], row: Row, words: ReturnWords): boolean {
  if (row.hook !== 'return' || !REVIEWERS.includes(row.subject)
    || row.verdict === undefined || !words.verdicts.includes(row.verdict)) {
    return false;
  }

  const launch = getLaunch(rows, row.agentId);

  return launch?.callerId === undefined && !FINISH_JUDGE.test(launch?.description ?? '');
}

function hasLaunchedReviewer(rows: readonly Row[], agentId: string): boolean {
  return rows.some((row) => row.hook === 'launch' && row.allowed
    && row.subject === DIFF_REVIEWER && row.callerId === agentId);
}

// The launch row of an agent is reached through its end row: the end row
// shares the agent id with the return and the call id with the launch.
function getLaunch(rows: readonly Row[], agentId: string | undefined): LaunchRow | undefined {
  const end = rows.find((row): row is EndRow =>
    row.hook === 'end' && row.agentId === agentId && row.toolUseId !== undefined);

  return end === undefined
    ? undefined
    : rows.find((row): row is LaunchRow =>
      row.hook === 'launch' && row.toolUseId === end.toolUseId);
}

// A deep launch by the main agent: the judge of a whole plan, which the
// write-plan skill launches after the last slice or in the plan stage, or of
// a sub-plan, which carries the sub-plan's id.
function isPlanLaunch(launch: LaunchRow): boolean {
  return launch.callerId === undefined && launch.description.startsWith(DEEP);
}

function isPlanReview(record: AgentRecord, launch: LaunchRow | undefined): boolean {
  return launch !== undefined && isPlanLaunch(launch)
    && readDeepReview(record, launch).kind === 'plan';
}

function getDeepLandedOn(review: DeepReview, judge: ReturnRow): Completion | undefined {
  switch (review.kind) {
    case 'sub-plan-build':
      return getLatestBefore(review.builders, judge);
    case 'plan':
    case 'quick-sub-plan':
      return undefined;
  }
}

// Only a diff review reads the sub-plan's id: write-plan launches a
// plan-reviewer or a bug-hunter of a sub-plan with it too, and those judge
// no builder's work.
function readDeepReview(record: AgentRecord, review: LaunchRow): DeepReview {
  const { rows, completions } = record;
  const subPlanId = readSubPlanId(review.description);

  if (review.subject !== DIFF_REVIEWER || subPlanId === undefined) {
    return { kind: 'plan' };
  }

  const range = { review, subPlanId, since: getRangeStart(record, review, subPlanId) };
  const builders = completions.filter((completion) => completion.subject === BUILDER
    && isSubPlanBuild(getLaunch(rows, completion.agentId), range));

  if (builders.length > 0) {
    return { kind: 'sub-plan-build', builders };
  }

  return rows.some((row) => isSubPlanFinish(row, range))
    ? { kind: 'plan' }
    : { kind: 'quick-sub-plan' };
}

// The time the range of a sub-plan's review starts; undefined when the range
// takes in the whole session.
function getRangeStart(
  record: AgentRecord,
  review: LaunchRow,
  subPlanId: string,
): string | undefined {
  const earlier = record.rows.filter((row): row is LaunchRow => row.hook === 'launch'
    && row.allowed && row.callerId === undefined && row.sessionId === review.sessionId
    && row.time < review.time);
  const masterReviews = earlier.filter((launch) => launch.subject === PLAN_REVIEWER
    && readSubPlanId(launch.description) === undefined);

  return earlier
    .filter((launch) => launch.subject === DIFF_REVIEWER
      && readSubPlanId(launch.description) === subPlanId && !isSentBack(record, launch))
    .map((subPlanReview) => getEarliestAfter(masterReviews, subPlanReview.time))
    .reduce<string | undefined>((latest, time) =>
      time !== undefined && (latest === undefined || time > latest) ? time : latest, undefined);
}

// A launch reaches its agent through its end row, which shares its call id.
function isSentBack(record: AgentRecord, launch: LaunchRow): boolean {
  const end = record.rows.find((row): row is EndRow => row.hook === 'end'
    && row.toolUseId !== undefined && row.toolUseId === launch.toolUseId);

  return end !== undefined && record.sentBack.has(end.agentId);
}

function getEarliestAfter(launches: readonly LaunchRow[], time: string): string | undefined {
  return launches
    .filter((launch) => launch.time > time)
    .reduce<string | undefined>((earliest, launch) =>
      earliest === undefined || launch.time < earliest ? launch.time : earliest, undefined);
}

function readSubPlanId(description: string): string | undefined {
  return SUB_PLAN_ID.exec(description)?.[1];
}

function isSubPlanBuild(launch: LaunchRow | undefined, range: SubPlanRange): boolean {
  return launch !== undefined && launch.callerId === undefined
    && isInRange(launch, range) && launch.time < range.review.time
    && readSubPlanId(launch.description) === range.subPlanId;
}

function isSubPlanFinish(row: Row, range: SubPlanRange): boolean {
  return row.hook === 'launch' && row.allowed && row.subject === FINISHER
    && isInRange(row, range) && row.time <= range.review.time
    && row.description.startsWith(`${ DEEP } ${ range.subPlanId } S`);
}

function isInRange(launch: LaunchRow, range: SubPlanRange): boolean {
  return launch.sessionId === range.review.sessionId
    && (range.since === undefined || launch.time > range.since);
}

function getLatestBefore(
  builders: readonly Completion[],
  judge: ReturnRow,
): Completion | undefined {
  return builders
    .filter((builder) => builder.sessionId === judge.sessionId && builder.time < judge.time)
    .reduce<Completion | undefined>((latest, builder) =>
      latest === undefined || builder.time >= latest.time ? builder : latest, undefined);
}

function isReworkReturn(row: Row, words: ReturnWords): row is ReturnRow {
  return row.hook === 'return' && row.verdict !== undefined
    && words.reworkVerdicts.includes(row.verdict);
}
