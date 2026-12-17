import { limits } from '../../../../shared/orchestra/limits.ts';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { field, readRecord } from '../../../../shared/files/read-record.ts';
import { lacksAllowance } from '../../../../shared/history/work-slot.ts';
import { getSettingPath } from '../../../../shared/settings/resolve-setting.ts';
import { readFinishList } from '../../afk/record/read-finish-list.ts';
import { readRunState, type RunState } from '../../afk/state/read-run-state.ts';
import { DEFAULT_LIMIT, readLimit } from '../../../../shared/settings/read-limit.ts';
import { toAgentType } from '../../to-agent-type.ts';
import { inheritedBudget } from './inherited-budget.ts';
import type { Launch } from './parse-launch.ts';

const LAUNCHES_DIR = 'launches';
const RUN_REFUSAL = "the run's launch limit is used up; "
  + 'go on in this session without new subagents';
const UNKNOWN_ALLOWANCE = 'The inherited budget is unknown, not exhausted: the previous writer '
  + 'recorded no allowance. Go on without new subagents';

// The review of a finish item, which an /afk run launches past its limit
// MAX_JUDGE_LAUNCHES times for each item, whether or not a verdict follows.
const JUDGE_TYPE = toAgentType('diff-reviewer');
const JUDGE_DESCRIPTION = /^\[standard\] judge (F[1-9]\d*)$/u;

// The judge launches an item gets past the limit of its run.
export const MAX_JUDGE_LAUNCHES = limits.reviewAllowance;

// Counts the launch against the session's budget and returns undefined, or
// returns why it does not fit. The person sets the budget for every session
// in <dataDir>/launch-limit and for one session in the session's file
// launch-limit, at the path getSettingPath gives, which wins; a file that holds
// no whole number refuses. In an active /afk run the refusal names no person,
// and the review of an item the run's finish list checks by a review passes
// the limit MAX_JUDGE_LAUNCHES times for the item of that run, each logged as
// 'judge <runId> F<n>' in place of '+'.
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

    if (judgeLine === undefined || countOf(lines, judgeLine) >= MAX_JUDGE_LAUNCHES) {
      return RUN_REFUSAL;
    }

    line = judgeLine;
  }

  const refusal = inheritedBudget(dataDir, sessionId);

  if (refusal !== undefined) {
    return hasUnknownAllowance(dataDir, sessionId) ? UNKNOWN_ALLOWANCE : refusal;
  }

  const logPath = getLogPath(dataDir, sessionId);

  mkdirSync(dirname(logPath), { recursive: true });
  appendFileSync(logPath, `${ line }\n`);

  return undefined;
}

// Whether the work the session's marker of an inherited budget names holds no
// allowance, which inheritedBudget refuses in the words of a spent one. It
// reads the marker as inheritedBudget does, after that has refused.
function hasUnknownAllowance(dataDir: string, sessionId: string): boolean {
  const saved = readRecord(getSettingPath(dataDir, 'handoff.json', sessionId));
  const { generation } = saved;
  const base = field(saved, 'base');

  return saved.format === 1 && isAbsolute(base) && typeof generation === 'number'
    && lacksAllowance({
      store: { base, project: field(saved, 'project') },
      client: 'claude',
      session: sessionId,
      id: field(saved, 'id'),
      generation,
    });
}

// Counts the launches admitted for the session.
export function countLaunches(dataDir: string, sessionId: string): number {
  return readLaunchLog(dataDir, sessionId).length;
}

// One line for each launch admitted: '+', or 'judge <runId> F<n>' for the
// review of a finish item admitted past the limit of a run.
export function readLaunchLog(dataDir: string, sessionId: string): readonly string[] {
  const logPath = getLogPath(dataDir, sessionId);

  return existsSync(logPath) ? readFileSync(logPath, 'utf8').split('\n').slice(0, -1) : [];
}

// The log line of a review of the run's item admitted past the limit.
export function formatJudgeLine(runId: string, item: string): string {
  return `judge ${ runId } ${ item }`;
}

function getLogPath(dataDir: string, sessionId: string): string {
  return join(dataDir, LAUNCHES_DIR, `${ sessionId }.log`);
}

// The session's run while it has not ended; an invalid state counts as no
// run.
function findActiveRun(dataDir: string, sessionId: string): RunState | undefined {
  const read = readRunState(dataDir, sessionId);

  return read.kind === 'run' && read.state.endedAt === undefined ? read.state : undefined;
}

// The log line of the launch when it is the review of an item the run's
// finish list checks by a review; item ids start again at F1 in every run.
function getJudgeLine(launch: Launch, run: RunState): string | undefined {
  const item = JUDGE_DESCRIPTION.exec(launch.description)?.[1];

  return launch.subagentType === JUDGE_TYPE && item !== undefined
    && isReviewItem(run.runDirectory, item)
    ? formatJudgeLine(run.runId, item)
    : undefined;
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
