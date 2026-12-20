import { limits } from '../../../../shared/orchestra/limits.ts';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { readFinishList } from '../../afk/record/read-finish-list.ts';
import { readRunRows } from '../../afk/record/read-run-rows.ts';
import { readRunState, type RunState } from '../../afk/state/read-run-state.ts';
import { DEFAULT_LIMIT, readLimit } from '../../../../shared/settings/read-limit.ts';
import { getSettingPath, type Leaf } from '../../../../shared/settings/resolve-setting.ts';
import { toAgentType } from '../../to-agent-type.ts';
import { inheritedBudget } from './inherited-budget.ts';
import type { Launch } from './parse-launch.ts';

export const LAUNCHES: Leaf = { plugin: 'orchestra', name: 'launches' };

const RUN_REFUSAL = "the run's launch limit is used up; "
  + 'go on in this session without new subagents';

// The review an /afk run launches past its limit MAX_JUDGE_LAUNCHES times
// for each id: of a finish item, F<n>, whether or not a verdict follows, of
// the finish list, R<n>, or of the run's direction, D<n>, each of these two
// only while its last judge row has no verdict. The ids are those of
// afk/record/judge/judge-ids.ts, which this shared hook cannot import.
const JUDGE_TYPE = toAgentType('diff-reviewer');
const JUDGE_DESCRIPTION = /^\[standard\] judge (F[1-9]\d*|R(?:0|[1-9]\d*)|D[1-9]\d*)$/u;
const ITEM_PREFIX = 'F';
// The answers of a reviewer that are verdicts; any other word asks again.
const VERDICTS: ReadonlySet<unknown> = new Set(['APPROVE', 'REWORK']);

// The judge launches an id gets past the limit of its run.
export const MAX_JUDGE_LAUNCHES = limits.reviewAllowance;

// The judge launches of the finish list and the direction, R<n> and D<n>, a
// run gets past its limit, all their ids together, since each judge row the
// record writes opens a new id.
export const MAX_ASKED_JUDGE_LAUNCHES = 10;

// Counts the launch against the session's budget and returns undefined, or
// returns why it does not fit. The person sets the budget for every session
// in the global launch-limit and for one session in the session's file
// launch-limit, at the path getSettingPath gives, which wins; a file that holds
// no whole number refuses. In an active /afk run the refusal names no person,
// and the review of an item the run's finish list checks by a review, or of
// the list or the direction while the run's last judge row of it waits for a
// verdict, passes the limit MAX_JUDGE_LAUNCHES times for the id in that run,
// the reviews of the list and the direction MAX_ASKED_JUDGE_LAUNCHES times in
// all, each logged as 'judge <runId> <id>' in place of '+'.
export function admitLaunch(dataDir: string, launch: Launch): string | undefined {
  const { sessionId } = launch;
  const limit = readLimit(dataDir, sessionId);

  if (limit.kind === 'invalid') {
    return `${ limit.path } holds no whole number; the person writes one there, `
      + `such as ${ String(DEFAULT_LIMIT) }`;
  }

  const lines = readLaunchLog(dataDir, sessionId);
  let line = '+';

  if (lines.length >= limit.value) {
    const run = findActiveRun(dataDir, sessionId);

    if (run === undefined) {
      return `${ String(lines.length) } subagents were launched in this session and its limit is `
        + `${ String(limit.value) }; the person can raise it with /orchestra:agent-limit <n>`;
    }

    const judgeLine = getJudgeLine(launch, run);

    if (
      judgeLine === undefined
      || countOf(lines, judgeLine) >= MAX_JUDGE_LAUNCHES
      || (isAskedLine(judgeLine, run.runId)
        && lines.filter((known) => isAskedLine(known, run.runId)).length
          >= MAX_ASKED_JUDGE_LAUNCHES)
    ) {
      return RUN_REFUSAL;
    }

    line = judgeLine;
  }

  const refusal = inheritedBudget(dataDir, sessionId);

  if (refusal !== undefined) {
    return refusal;
  }

  const logPath = getLogPath(dataDir, sessionId);

  mkdirSync(dirname(logPath), { recursive: true });
  appendFileSync(logPath, `${ line }\n`);

  return undefined;
}

// Counts the launches admitted for the session.
export function countLaunches(dataDir: string, sessionId: string): number {
  return readLaunchLog(dataDir, sessionId).length;
}

// One line for each launch admitted: '+', or 'judge <runId> <id>' for a
// review admitted past the limit of a run.
export function readLaunchLog(dataDir: string, sessionId: string): readonly string[] {
  const logPath = getLogPath(dataDir, sessionId);

  return existsSync(logPath) ? readFileSync(logPath, 'utf8').split('\n').slice(0, -1) : [];
}

// The log line of a review of the run admitted past the limit.
export function formatJudgeLine(runId: string, item: string): string {
  return `judge ${ runId } ${ item }`;
}

function getLogPath(dataDir: string, sessionId: string): string {
  return `${ getSettingPath(dataDir, LAUNCHES, sessionId) }.log`;
}

// The session's run while it has not ended; an invalid state counts as no
// run.
function findActiveRun(dataDir: string, sessionId: string): RunState | undefined {
  const read = readRunState(dataDir, sessionId);

  return read.kind === 'run' && read.state.endedAt === undefined ? read.state : undefined;
}

// The log line of the launch when it is the review of an item the run's
// finish list checks by a review, or a review of the list or the direction
// whose last judge row in the run's record waits for a verdict; ids start
// again in every run.
function getJudgeLine(launch: Launch, run: RunState): string | undefined {
  const id = JUDGE_DESCRIPTION.exec(launch.description)?.[1];
  const isAsked = (known: string): boolean => (known.startsWith(ITEM_PREFIX)
    ? isReviewItem(run.runDirectory, known)
    : isAwaitingVerdict(run.runDirectory, known));

  return launch.subagentType === JUDGE_TYPE && id !== undefined && isAsked(id)
    ? formatJudgeLine(run.runId, id)
    : undefined;
}

// Whether the run's record holds a judge row of the id, which record judge,
// record revise or the Stop hook writes when it asks the review, and no
// APPROVE or REWORK of the id on the hash of its last judge row; a record that
// cannot be read holds none.
function isAwaitingVerdict(runDirectory: string, id: string): boolean {
  try {
    const rows = readRunRows(runDirectory);
    const judge = rows.findLast((row) => row.kind === 'judge' && row.fields.item === id);

    return judge !== undefined && !rows.some(({ kind, fields }) => kind === 'verdict'
      && fields.item === id && fields.hash === judge.fields.hash && VERDICTS.has(fields.verdict));
  } catch {
    return false;
  }
}

// Whether the log line is that of a review of the run's finish list or
// direction admitted past the limit.
function isAskedLine(line: string, runId: string): boolean {
  const prefix = formatJudgeLine(runId, '');

  return line.startsWith(prefix) && !line.slice(prefix.length).startsWith(ITEM_PREFIX);
}

// Whether the run's finish.json holds the item with a review as its check;
// a list that is missing, unreadable or not of its form holds none.
function isReviewItem(runDirectory: string, item: string): boolean {
  try {
    const read = readFinishList(runDirectory);

    return read.kind === 'list'
      && read.list.items.some(({ id, check }) => id === item && check.kind === 'review');
  } catch {
    return false;
  }
}

function countOf(lines: readonly string[], line: string): number {
  return lines.filter((known) => known === line).length;
}
