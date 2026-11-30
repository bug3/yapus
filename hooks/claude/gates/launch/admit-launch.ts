import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readRunState } from '../../delegator/afk/state/read-run-state.ts';
import { DEFAULT_LIMIT, readLimit } from '../../delegator/settings/read-limit.ts';
import type { Launch } from './parse-launch.ts';

const LAUNCHES_DIR = 'launches';
const RUN_REFUSAL = "the run's launch limit is used up; "
  + 'go on in this session without new subagents';

// The review of a finish item, which an /afk run launches past its limit
// MAX_JUDGE_LAUNCHES times for each item, whether or not a verdict follows.
const JUDGE_TYPE = 'delegator:diff-reviewer';
const JUDGE_DESCRIPTION = /^\[standard\] judge (F[1-9]\d*)$/u;
const MAX_JUDGE_LAUNCHES = 3;

// Counts the launch against the session's budget and returns undefined, or
// returns why it does not fit. The person sets the budget for every session
// in <dataDir>/launch-limit and for one session in
// <dataDir>/sessions/<sessionId>.launch-limit, which wins; a file that holds
// no whole number refuses. In an active /afk run the refusal names no person,
// and the review of a finish item passes the limit three times for the item
// of that run, each logged as 'judge <runId> F<n>' in place of '+'.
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
    const runId = findActiveRunId(dataDir, sessionId);

    if (runId === undefined) {
      return `${ String(lines.length) } subagents were launched in this session and its limit is `
        + `${ String(limit.value) }; the person can raise it with /delegator:agent-limit <n>`;
    }

    const judgeLine = getJudgeLine(launch, runId);

    if (judgeLine === undefined || countOf(lines, judgeLine) >= MAX_JUDGE_LAUNCHES) {
      return RUN_REFUSAL;
    }

    line = judgeLine;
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

// One line for each launch admitted: '+', or 'judge <runId> F<n>' for the
// review of a finish item admitted past the limit of a run.
export function readLaunchLog(dataDir: string, sessionId: string): readonly string[] {
  const logPath = getLogPath(dataDir, sessionId);

  return existsSync(logPath) ? readFileSync(logPath, 'utf8').split('\n').slice(0, -1) : [];
}

function getLogPath(dataDir: string, sessionId: string): string {
  return join(dataDir, LAUNCHES_DIR, `${ sessionId }.log`);
}

// The id of the session's run while it has not ended; an invalid state
// counts as no run.
function findActiveRunId(dataDir: string, sessionId: string): string | undefined {
  const read = readRunState(dataDir, sessionId);

  return read.kind === 'run' && read.state.endedAt === undefined ? read.state.runId : undefined;
}

// The log line of the launch when it is the review of a finish item of the
// run, whose ids start again at F1 in every run.
function getJudgeLine(launch: Launch, runId: string): string | undefined {
  const item = JUDGE_DESCRIPTION.exec(launch.description)?.[1];

  return launch.subagentType === JUDGE_TYPE && item !== undefined
    ? `judge ${ runId } ${ item }`
    : undefined;
}

function countOf(lines: readonly string[], line: string): number {
  return lines.filter((known) => known === line).length;
}
