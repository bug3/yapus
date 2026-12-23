import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { isSafeId } from '../../../shared/is-safe-id.ts';
import { getSettingPath, type Leaf } from '../../../shared/settings/resolve-setting.ts';
import { withRunLock } from './with-run-lock.ts';

// The run state Claude Code's afk programs write for a session, and the
// values its reader takes; hooks/codex may not import that reader.
const STATE: Leaf = { plugin: 'autonomia', name: 'afk.json' };
const PLAN_SOURCES: readonly string[] = ['prompt-log', 'master', 'candidate', 'none'];
const END_REASONS: readonly string[] = ['finished', 'held', 'time-limit', 'off'];
const MISSING = 'ENOENT';
const RUN_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z$/u;

export interface SessionRun {
  readonly runId: string;
  readonly runDirectory: string;
  readonly projectRoot: string;
  readonly workRoot: string;
  readonly deadline: string;
}

export type SessionRunState =
  | { readonly kind: 'none' }
  | { readonly kind: 'active' | 'ended'; readonly run: SessionRun }
  | { readonly kind: 'invalid'; readonly path: string };

type Fields = Readonly<Record<string, unknown>>;

type StateFile =
  | Extract<SessionRunState, { kind: 'none' | 'invalid' }>
  | { readonly kind: 'loaded'; readonly path: string; readonly fields: Fields & RunFields };

interface RunFields {
  readonly nestedSessions: boolean;
  readonly billing: { readonly authMethod: string; readonly apiProvider: string };
  readonly runId: string;
  readonly runDirectory: string;
  readonly projectRoot: string;
  readonly deadline: string;
  readonly workRoot?: string | null;
  readonly endedAt?: string | null;
}

// The session's run in the state directory, read from its afk.json: none
// with no file, ended once it holds endedAt, active before, whatever its
// deadline, and invalid with its path for a file Claude Code's reader
// (hooks/claude/shared/afk/state/read-run-state.ts) calls invalid: not JSON,
// or a field missing or of another type. A file that exists but cannot be
// read throws, as there.
export function readSessionRun(stateDir: string, session: string): SessionRunState {
  return describeRun(readStateFile(stateDir, session));
}

// A Claude job needs both the run's permission and its own fresh sign-in check.
export function allowsClaude(stateDir: string, session: string): boolean {
  const file = readStateFile(stateDir, session);

  if (file.kind !== 'loaded') {
    return file.kind === 'none';
  }

  const { fields } = file;

  return typeof fields.endedAt === 'string' || (fields.nestedSessions
    && fields.billing.authMethod === 'claude.ai' && fields.billing.apiProvider === 'firstParty'
    && Date.now() < Date.parse(fields.deadline));
}

// The imported record program writes its model rows here, inside the run.
function localDecisions(runDirectory: string): string {
  return join(runDirectory, 'decisions');
}

// Before handing a command to the shell, including for a run resumed after
// an upgrade, keep the record program's writes local.
export function prepareRun(stateDir: string, session: string): SessionRunState {
  return withPreparedRun(stateDir, session, (state) => state);
}

// A tool call or Stop outside a run must not create a session directory.
// Only absence can be decided outside the lock.
export function withPreparedRun<T>(
  stateDir: string,
  session: string,
  use: (state: SessionRunState) => T,
): T {
  if (statSync(statePath(stateDir, session), { throwIfNoEntry: false }) === undefined) {
    return use({ kind: 'none' });
  }

  return withRunLock(stateDir, session, () => use(prepareLockedRun(stateDir, session)));
}

// Called by a start and Stop while they already hold the session lock.
export function prepareLockedRun(stateDir: string, session: string): SessionRunState {
  const file = readStateFile(stateDir, session);
  const state = describeRun(file);

  if (file.kind === 'loaded' && state.kind === 'active') {
    const recordDirectory = localDecisions(state.run.runDirectory);

    if (file.fields.recordDirectory !== recordDirectory) {
      writeRecord(file.path, { ...file.fields, recordDirectory });
    }
  }

  return state;
}

function statePath(stateDir: string, session: string): string {
  if (!isSafeId(session)) {
    throw new Error('Invalid session id');
  }

  return getSettingPath(stateDir, STATE, session);
}

function readStateFile(stateDir: string, session: string): StateFile {
  const path = statePath(stateDir, session);
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return { kind: 'none' };
    }

    throw error;
  }

  const fields = parseState(text);

  return fields === undefined ? { kind: 'invalid', path } : { kind: 'loaded', path, fields };
}

function parseState(text: string): (Fields & RunFields) | undefined {
  let fields: unknown;

  try {
    fields = JSON.parse(text);
  } catch {
    return undefined;
  }

  return isRecord(fields) && hasRunFields(fields) ? fields : undefined;
}

function describeRun(file: StateFile): SessionRunState {
  if (file.kind !== 'loaded') {
    return file;
  }

  const { runId, runDirectory, projectRoot, deadline, workRoot, endedAt } = file.fields;
  const run = { runId, runDirectory, projectRoot, deadline, workRoot: workRoot ?? projectRoot };

  return { kind: endedAt === undefined || endedAt === null ? 'active' : 'ended', run };
}

// Whether the fields hold every value Claude Code's reader requires, each of
// its type; an optional value may be left out or null.
function hasRunFields(fields: Fields): fields is Fields & RunFields {
  const { pluginDataDir, billing } = fields;

  return typeof fields.runDirectory === 'string' && typeof fields.projectRoot === 'string'
    && typeof pluginDataDir === 'string' && isAbsolute(pluginDataDir)
    && typeof fields.runId === 'string' && RUN_ID.test(fields.runId)
    && isIsoTime(fields.startedAt) && isIsoTime(fields.deadline)
    && typeof fields.nestedSessions === 'boolean'
    && isCount(fields.launchesBefore) && isCount(fields.unchangedStops)
    && isOneOf(PLAN_SOURCES, fields.planSource)
    && isRecord(billing) && typeof billing.authMethod === 'string'
    && typeof billing.apiProvider === 'string'
    && isOptional(fields.plan, isString) && isOptional(fields.recordDirectory, isString)
    && isOptional(fields.workRoot, isString) && isOptional(fields.text, isString)
    && isOptional(fields.endedAt, isIsoTime)
    && isOptional(fields.endReason, (value) => isOneOf(END_REASONS, value))
    && isOptional(fields.apiSteps, isCount);
}

function isOptional(value: unknown, isOfType: (value: unknown) => boolean): boolean {
  return value === undefined || value === null || isOfType(value);
}

function isOneOf(values: readonly string[], value: unknown): boolean {
  return values.some((known) => known === value);
}

function isString(value: unknown): boolean {
  return typeof value === 'string';
}

// A time as toISOString writes it, so a deadline compares as a number.
function isIsoTime(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false;
  }

  const time = Date.parse(value);

  return !Number.isNaN(time) && new Date(time).toISOString() === value;
}

function isCount(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
