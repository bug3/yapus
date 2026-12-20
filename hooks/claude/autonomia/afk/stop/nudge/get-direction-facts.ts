import type { StoredRow } from '../../../../shared/afk/record/read-run-rows.ts';
import { toOneLine } from '../../../../shared/afk/report/format-code.ts';
import type { RunState } from '../../../../shared/afk/state/read-run-state.ts';
import type { FinishResults } from '../../../../../shared/afk/finish-limits.ts';
import { type PlanRow, toPlanId } from '../../../plans/read-plan-rows.ts';
import { getListRevision } from '../../record/judge/judge-ids.ts';
import { type FileRead, OUTCOMES } from '../../report/read-finish-files.ts';
import type { SessionLaunch } from '../../state/read-session-launches.ts';
import { getDirectionNotice, stopReasons } from '../stop-reasons.ts';
import type { ReadyWork } from './get-ready-work.ts';

// What the direction check reads at a stop: the stop's ISO time, the run's
// state, its record, the rows of its bound plan and the plan's ready work,
// both undefined with no plan, the launches of the run's session since its
// start and its last finish check.
export interface DirectionInput {
  readonly time: string;
  readonly state: RunState;
  readonly rows: readonly StoredRow[];
  readonly plan: { readonly kind: 'master' | 'slices'; readonly rows: readonly PlanRow[] }
    | undefined;
  readonly work: ReadyWork | undefined;
  readonly launches: readonly SessionLaunch[];
  readonly results: FileRead<FinishResults>;
}

// The direction facts the Stop hook gives the main agent, with the line the
// screen shows and the plan ids, as the plan writes them, of the rows done
// and ready then.
export interface DirectionFacts {
  readonly reason: string;
  readonly notice: string;
  readonly done: readonly string[];
  readonly ready: readonly string[];
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
// The time after the last direction check, or the run's start, at whose
// first stop the facts are due.
const INTERVAL_MS = 30 * MINUTE_MS;
const CHECK = 'check';
const DIRECTION = 'direction';
const BUILDERS: ReadonlySet<string> = new Set(['orchestra:finisher', 'orchestra:builder']);
const PLAN_REVIEWER = 'orchestra:plan-reviewer';
const RUN_PLAN = 'the run\'s plan';
const SUB_PLAN = /^SP\d+$/u;
const NONE = 'none';

// Whether the direction facts are due at the stop's time: 30 minutes or more
// after the time of the run's last direction check row, or after its start
// when there is none. Reads nothing but its arguments.
export function isDirectionDue(
  rows: readonly StoredRow[],
  startedAt: string,
  time: string,
): boolean {
  const last = findLastCheck(rows);
  const since = last === undefined ? startedAt : getTime(last);

  return Date.parse(time) - Date.parse(since) >= INTERVAL_MS;
}

// The direction facts at a stop: where the run stands against its plan, its
// time, its finish items, its launches and its finish list revisions since
// the last direction check, or since the start with none, as lines of the
// reason with the answer the main agent gives, and the line the screen shows.
// Counts read top-level launches alone. Reads nothing but its arguments.
export function getDirectionFacts(input: DirectionInput): DirectionFacts {
  const { time, rows, plan, work } = input;
  const last = findLastCheck(rows);
  const done = plan?.rows.filter(({ state }) => state === 'done') ?? [];
  const ready = work?.kind === 'read' ? work.ready : [];
  const at = formatMinute(time);
  const counts = getCounts(input.results);
  const lines = [
    ...getPreviousLines(rows),
    getTimeLine(input),
    getFinishLine(input.results, counts),
    ...getPlanLines(input, done, last),
    getLaunchLine(input.launches, last === undefined ? input.state.startedAt : getTime(last)),
    ...getRepeatLines(input.launches),
    getRevisionLine(rows, last),
  ];

  return {
    reason: stopReasons.direction(at, lines),
    notice: getDirectionNotice(at, counts, getPlanNotice(plan, done.length, work)),
    done: done.map(({ label }) => label),
    ready: ready.map(({ label }) => label),
  };
}

// The line that names what the main agent's last direction row promised;
// none before its first row.
function getPreviousLines(rows: readonly StoredRow[]): string[] {
  const last = rows.findLast(({ kind }) => kind === DIRECTION);

  if (last === undefined) {
    return [];
  }

  return [`- Your last direction row, at ${ formatMinute(getTime(last)) }, promised: `
    + `${ toOneLine(getText(last.fields.next)) }.`];
}

function getTimeLine({ time, state }: DirectionInput): string {
  const left = Math.max(0, Date.parse(state.deadline) - Date.parse(time));
  const hours = Math.floor(left / HOUR_MS);
  const minutes = Math.floor((left % HOUR_MS) / MINUTE_MS);
  const total = (Date.parse(state.deadline) - Date.parse(state.startedAt)) / HOUR_MS;

  return `- Time left: ${ String(hours) } h ${ String(minutes) } min of `
    + `${ String(Math.round(total * 100) / 100) } h.`;
}

function getFinishLine(results: FileRead<FinishResults>, counts: string): string {
  return results.kind === 'read'
    ? `- Finish items: ${ counts } at the last finish check, `
      + `${ formatMinute(results.value.checkedAt) }.`
    : `- Finish items: ${ counts }.`;
}

// The counts of the last finish check as the report's head gives them.
function getCounts(results: FileRead<FinishResults>): string {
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

      return `${ text } of ${ String(items.length) } finish items`;
    }
  }
}

// The plan rows done since the last direction check, or at the first check
// those done so far, its baseline, and the rows done in all, and the rows
// ready and not started; one line that says no ready work is computed with
// no plan.
function getPlanLines(
  { plan, work }: DirectionInput,
  done: readonly PlanRow[],
  last: StoredRow | undefined,
): string[] {
  if (plan === undefined) {
    return ['- Plan: none, so no ready work is computed.'];
  }

  const label = last === undefined
    ? `- Plan rows done so far, at the first check: ${ formatLabels(done) }`
    : `- Plan rows done since the last check: ${ formatLabels(getDoneSince(done, last)) }`;
  const readyText = work?.kind === 'read'
    ? formatLabels(work.ready)
    : 'not computed, since no launch since the handover names a plan row';

  return [
    `${ label }; done in all: ${ String(done.length) } of ${ String(plan.rows.length) }.`,
    `- Ready and not started: ${ readyText }.`,
  ];
}

// The done rows the last direction check row did not hold as done.
function getDoneSince(done: readonly PlanRow[], last: StoredRow): PlanRow[] {
  const before = new Set(readIds(last.fields.done));

  return done.filter(({ id }) => !before.has(id));
}

function getLaunchLine(launches: readonly SessionLaunch[], since: string): string {
  const after = getTopLevel(launches)
    .filter((launch) => Date.parse(launch.time) >= Date.parse(since));
  const building = after.filter(({ agentType }) => BUILDERS.has(agentType)).length;
  const reviews = after.filter(({ agentType }) => agentType === PLAN_REVIEWER).length;

  return `- Launches since the last check: ${ String(building) } for building, `
    + `${ String(reviews) } plan reviews.`;
}

// The plan-reviewer launches after each plan's first since the start, the
// plan being the sub-plan the first SP tag names or else the run's own; no
// line when there is none.
function getRepeatLines(launches: readonly SessionLaunch[]): string[] {
  const reviews = new Map<string, number>();

  for (const { tags } of getTopLevel(launches).filter(isPlanReview)) {
    const plan = tags.map((tag) => toPlanId(tag)).find((id) => SUB_PLAN.test(id ?? ''));
    const key = plan ?? RUN_PLAN;

    reviews.set(key, (reviews.get(key) ?? 0) + 1);
  }

  const repeated = [...reviews].filter(([, count]) => count > 1);
  const repeats = repeated.reduce((sum, [, count]) => sum + count - 1, 0);

  return repeats === 0
    ? []
    : [`- Repeat plan reviews since the handover: ${ String(repeats) }, of `
      + `${ repeated.map(([plan]) => plan).join(', ') }.`];
}

// The revisions since the last direction check, and the reviews of the
// finish list whose last judge row has no verdict on its hash.
function getRevisionLine(rows: readonly StoredRow[], last: StoredRow | undefined): string {
  const revisions = rows
    .filter(({ n, kind }) => kind === 'revision' && n > (last?.n ?? 0)).length;
  const judged = new Map<string, StoredRow>();

  for (const row of rows) {
    const { item } = row.fields;

    if (row.kind === 'judge' && typeof item === 'string' && getListRevision(item) !== undefined) {
      judged.set(item, row);
    }
  }

  const open = [...judged]
    .filter(([item, judge]) => !rows.some(({ kind, fields }) => kind === 'verdict'
      && fields.item === item && fields.hash === judge.fields.hash))
    .map(([item]) => item)
    .sort((a, b) => (getListRevision(a) ?? 0) - (getListRevision(b) ?? 0));

  return `- Finish list revisions since the last check: ${ String(revisions) }; without a `
    + `verdict: ${ open.length === 0 ? NONE : open.join(', ') }.`;
}

function getPlanNotice(
  plan: DirectionInput['plan'],
  done: number,
  work: ReadyWork | undefined,
): string | undefined {
  if (plan === undefined) {
    return undefined;
  }

  const ready = work?.kind === 'read'
    ? `${ String(work.ready.length) } ready and not started`
    : 'ready work not computed';

  return `${ String(done) } of ${ String(plan.rows.length) } plan rows done; ${ ready }`;
}

function findLastCheck(rows: readonly StoredRow[]): StoredRow | undefined {
  return rows.findLast(({ kind, fields }) => kind === CHECK && fields.scope === DIRECTION);
}

function getTopLevel(launches: readonly SessionLaunch[]): SessionLaunch[] {
  return launches.filter(({ isNested }) => !isNested);
}

function isPlanReview({ agentType }: SessionLaunch): boolean {
  return agentType === PLAN_REVIEWER;
}

// The plan ids a check row's field names, as toPlanId gives them.
function readIds(value: unknown): string[] {
  return (Array.isArray(value) ? value : []).flatMap((written: unknown) => {
    const id = typeof written === 'string' ? toPlanId(written) : undefined;

    return id === undefined ? [] : [id];
  });
}

function formatLabels(rows: readonly PlanRow[]): string {
  return rows.length === 0 ? NONE : rows.map(({ label }) => label).join(', ');
}

function getTime(row: StoredRow): string {
  return getText(row.fields.time);
}

function getText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

// An ISO time to the minute, as <YYYY-MM-DD>T<HH:MM>Z; a time that does not
// parse as it stands, on one line.
function formatMinute(time: string): string {
  const parsed = Date.parse(time);

  return Number.isNaN(parsed)
    ? toOneLine(time)
    : `${ new Date(parsed).toISOString().slice(0, 16) }Z`;
}
