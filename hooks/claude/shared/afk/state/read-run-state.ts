import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { isRecord } from '../../../../shared/is-record.ts';
import { getRunStatePath } from './get-run-state-path.ts';

// Where the run's plan came from: the session's last plan line in the prompt
// log, the master plan of a sub-plan that line names, the newest plan.md when
// the log names none (orchestra's mode off), or no plan.
export const PLAN_SOURCES = ['prompt-log', 'master', 'candidate', 'none'] as const;

export type PlanSource = (typeof PLAN_SOURCES)[number];

// How a run ended: its finish list passed, every failing item is held on a
// guard row, its time limit passed, or the person typed /afk off.
export const END_REASONS = ['finished', 'held', 'time-limit', 'off'] as const;

export type EndReason = (typeof END_REASONS)[number];

// The two values of claude auth status --json the guard keeps to tell a
// subscription from a billed login.
export interface Billing {
  readonly authMethod: string;
  readonly apiProvider: string;
}

// The state of a session's run, kept in the state directory. Times are ISO
// in UTC. An absent value, which the file leaves out, is undefined: no record
// directory, no plan, no handover text, or a run not yet ended.
export interface RunState {
  readonly runDirectory: string;
  // The state root, where the plan, the agreement and the run directory lie.
  readonly projectRoot: string;
  // The work root, the work tree whose git the run reads and restores; the
  // state root for a run started before the run state held it.
  readonly workRoot: string;
  // The plugin's data directory, an absolute path, which holds the marker
  // that a run is active and which the guard keeps the run out of; a state
  // without it is not a run state, so the guard never loses that directory.
  readonly pluginDataDir: string;
  // The person's decision record directory the prompt hook resolved, where
  // the run's decisions are written; absent when the hook resolved none or
  // for a run started before the run state held it.
  readonly recordDirectory: string | undefined;
  // <YYYY-MM-DD>T<HH-MM-SS>Z, the start in UTC.
  readonly runId: string;
  readonly startedAt: string;
  readonly deadline: string;
  // <YYYY-MM>/<topic> under .yapus/plans.
  readonly plan: string | undefined;
  readonly planSource: PlanSource;
  readonly text: string | undefined;
  readonly billing: Billing;
  readonly nestedSessions: boolean;
  // The commands naming an API key the run may let through; 0 for a run
  // started before the run state held it.
  readonly apiSteps: number;
  // Launches the session made before the run, so the end knows the run's own.
  readonly launchesBefore: number;
  // Blocked stops in a row with an unchanged tree stamp and finish results.
  readonly unchangedStops: number;
  readonly endedAt: string | undefined;
  readonly endReason: EndReason | undefined;
}

export type ReadRunState =
  | { readonly kind: 'absent' }
  | { readonly kind: 'invalid'; readonly path: string }
  | { readonly kind: 'run'; readonly state: RunState };

const MISSING = 'ENOENT';
const RUN_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z$/u;

// An optional value as the file holds it: left out or null is absent, any
// other value that is not of its type makes the file invalid.
type Optional<T> = { readonly kind: 'value'; readonly value: T | undefined } | undefined;

type Fields = Readonly<Record<string, unknown>>;

// The run state of the session: absent when there is no file, invalid with
// its path when the file is not JSON, a field is missing or of another type,
// or the plugin's data directory is not an absolute path. A file that exists
// but cannot be read throws.
export function readRunState(dataDir: string, sessionId: string): ReadRunState {
  const path = getRunStatePath(dataDir, sessionId);
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (isMissing(error)) {
      return { kind: 'absent' };
    }

    throw error;
  }

  const state = parseRunState(text);

  return state === undefined ? { kind: 'invalid', path } : { kind: 'run', state };
}

function parseRunState(text: string): RunState | undefined {
  let fields: unknown;

  try {
    fields = JSON.parse(text);
  } catch {
    return undefined;
  }

  if (!isRecord(fields)) {
    return undefined;
  }

  const {
    runDirectory, projectRoot, pluginDataDir, runId, startedAt, deadline, nestedSessions,
    launchesBefore, unchangedStops,
  } = fields;
  const planSource = findIn(PLAN_SOURCES, fields.planSource);
  const billing = parseBilling(fields.billing);
  const plan = getOptional(fields, 'plan', isString);
  const recordDirectory = getOptional(fields, 'recordDirectory', isString);
  const workRoot = getOptional(fields, 'workRoot', isString);
  const handoverText = getOptional(fields, 'text', isString);
  const endedAt = getOptional(fields, 'endedAt', isIsoTime);
  const endReason = getOptional(fields, 'endReason', isEndReason);
  const apiSteps = getOptional(fields, 'apiSteps', isCount);
  const hasFields = typeof runDirectory === 'string' && typeof projectRoot === 'string'
    && typeof pluginDataDir === 'string' && isAbsolute(pluginDataDir)
    && typeof runId === 'string' && RUN_ID.test(runId)
    && isIsoTime(startedAt) && isIsoTime(deadline)
    && typeof nestedSessions === 'boolean'
    && isCount(launchesBefore) && isCount(unchangedStops);

  if (
    !hasFields || planSource === undefined || billing === undefined || plan === undefined
    || recordDirectory === undefined || workRoot === undefined
    || handoverText === undefined || endedAt === undefined || endReason === undefined
    || apiSteps === undefined
  ) {
    return undefined;
  }

  return {
    runDirectory,
    projectRoot,
    workRoot: workRoot.value ?? projectRoot,
    pluginDataDir,
    recordDirectory: recordDirectory.value,
    runId,
    startedAt,
    deadline,
    plan: plan.value,
    planSource,
    text: handoverText.value,
    billing,
    nestedSessions,
    apiSteps: apiSteps.value ?? 0,
    launchesBefore,
    unchangedStops,
    endedAt: endedAt.value,
    endReason: endReason.value,
  };
}

function parseBilling(value: unknown): Billing | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const { authMethod, apiProvider } = value;

  return typeof authMethod === 'string' && typeof apiProvider === 'string'
    ? { authMethod, apiProvider }
    : undefined;
}

function getOptional<T>(
  fields: Fields,
  name: string,
  isOfType: (value: unknown) => value is T,
): Optional<T> {
  const value = fields[name];

  if (value === undefined || value === null) {
    return { kind: 'value', value: undefined };
  }

  return isOfType(value) ? { kind: 'value', value } : undefined;
}

function findIn<T extends string>(values: readonly T[], value: unknown): T | undefined {
  return values.find((known) => known === value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

// A time as toISOString writes it, in UTC with milliseconds, so a deadline
// compares as a number and never as NaN.
function isIsoTime(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }

  const time = Date.parse(value);

  return !Number.isNaN(time) && new Date(time).toISOString() === value;
}

function isEndReason(value: unknown): value is EndReason {
  return findIn(END_REASONS, value) !== undefined;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === MISSING;
}
