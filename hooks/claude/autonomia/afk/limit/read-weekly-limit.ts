import { spawnSync } from 'node:child_process';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';
import { SUBSCRIPTION } from '../guard/bash/get-money-skip.ts';

// What a run of claude left: the spawn's error, its exit code or the signal
// that ended it, and what it printed.
export interface ClaudeRun {
  readonly error: Error | undefined;
  readonly status: number | undefined;
  readonly signal: string | undefined;
  readonly stdout: string;
}

// Runs claude with the arguments, ended after the time limit in
// milliseconds; a test passes its own, so that no test starts claude.
export type ClaudeRunner = (args: readonly string[], timeoutMs: number) => ClaudeRun;

export type WeeklyLimit =
  | { readonly kind: 'read'; readonly lines: readonly string[] }
  | { readonly kind: 'unread'; readonly cause: string };

const CLAUDE = 'claude';
const USAGE_ARGS: readonly string[] = ['-p', '/usage', '--no-session-persistence'];
const TIMEOUT_SECONDS = 60;
const MS_PER_SECOND = 1000;
const TIMED_OUT = 'ETIMEDOUT';
const LINE_START = 'Current week (';
// What a week line holds when it carries a value: one without it, such as a
// heading whose value is on the next line, is no reading.
const PERCENT = '%';
const SHOWN = 'claude -p /usage';

// Runs claude, the first claude on PATH, with no input, as the hooks run it.
// At the time limit it is killed with SIGKILL, which no process can ignore:
// spawnSync waits for the process it signals to end, so a claude that
// ignored SIGTERM would hold the Stop hook, and the run's end, past the limit.
export function runClaude(args: readonly string[], timeoutMs: number): ClaudeRun {
  const { error, status, signal, stdout } = spawnSync(CLAUDE, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
  });

  return { error, status: status ?? undefined, signal: signal ?? undefined, stdout };
}

// The account's weekly limit: the lines claude -p /usage prints that open
// with `Current week (` and hold a percent sign, each trimmed, or why none
// was read. It reads only
// in a run with nested sessions on, on the claude.ai subscription, where the
// guard lets a nested session through as spending no money; every failure of
// the runner, its throw included, becomes the cause.
export function readWeeklyLimit(
  run: Pick<RunState, 'billing' | 'nestedSessions'>,
  runner: ClaudeRunner,
): WeeklyLimit {
  const { billing } = run;

  if (!run.nestedSessions) {
    return unread('nested Claude sessions are off in this run');
  }

  if (
    billing.authMethod !== SUBSCRIPTION.authMethod
    || billing.apiProvider !== SUBSCRIPTION.apiProvider
  ) {
    return unread('the run\'s login is not a claude.ai subscription');
  }

  let ran: ClaudeRun;

  try {
    ran = runner(USAGE_ARGS, TIMEOUT_SECONDS * MS_PER_SECOND);
  } catch (error) {
    return unread(`${ SHOWN } could not start: ${ getFirstLine(error) }`);
  }

  return readRun(ran);
}

function readRun(ran: ClaudeRun): WeeklyLimit {
  const { error, status, signal, stdout } = ran;

  if (error !== undefined) {
    return isTimedOut(error)
      ? unread(`${ SHOWN } did not end within ${ String(TIMEOUT_SECONDS) } seconds`)
      : unread(`${ SHOWN } could not start: ${ getFirstLine(error) }`);
  }

  if (status !== 0) {
    return unread(`${ SHOWN } exited ${ String(status ?? signal) }`);
  }

  const weekLines = stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith(LINE_START));
  const lines = weekLines.filter((line) => line.includes(PERCENT));

  if (weekLines.length === 0) {
    return unread(`no line opens with "${ LINE_START }"`);
  }

  return lines.length === 0
    ? unread(`no line that opens with "${ LINE_START }" holds a percent sign`)
    : { kind: 'read', lines };
}

function isTimedOut(error: Error): boolean {
  return 'code' in error && error.code === TIMED_OUT;
}

function unread(cause: string): WeeklyLimit {
  return { kind: 'unread', cause };
}
