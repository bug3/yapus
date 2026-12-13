import { existsSync } from 'node:fs';
import { formatRunCommand } from '../../../../shared/shell/format-run-command.ts';
import type { ApiKeyCommands, GuardVerdict } from '../guard/bash/get-bash-verdict.ts';
import { maskApiKeys } from '../guard/bash/get-money-skip.ts';
import { backUpPaths } from '../guard/tools/back-up-paths.ts';
import { getToolVerdict } from '../guard/tools/get-tool-verdict.ts';
import { appendRunRow, appendRunRowWithin } from '../record/append-run-row.ts';
import { readFinishList } from '../../../shared/afk/record/read-finish-list.ts';
import { readRunRows } from '../../../shared/afk/record/read-run-rows.ts';
import { getActiveMarkerPath } from '../../../shared/afk/state/get-run-state-path.ts';
import { readRunState, type RunState } from '../../../shared/afk/state/read-run-state.ts';
import type { RefuseRow } from '../state/run-row-kinds.ts';
import { doorReasons } from './door-reasons.ts';
import { getJudgeItem } from './get-judge-item.ts';
import { type DoorCall, type DoorEvent, parseDoorCall } from './parse-door-call.ts';
import { recordQuestions } from './record-questions.ts';
import { NO_STATE_DIRECTORY } from '../../../../shared/state/resolve-state-directory.ts';

export interface Input {
  readonly stdinText: string;
  // The plugin's data directory, which holds the marker that a run is active
  // on the machine.
  readonly pluginDataDir: string | undefined;
  // The state directory, where the session's run state lives.
  readonly dataDir: string | undefined;
  readonly home: string;
  // The environment git runs in for the guard, and the platform, whose file
  // systems may ignore case.
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly time: string;
}

export type Decision =
  | { readonly kind: 'allow' }
  | { readonly kind: 'deny'; readonly reason: string };

export type DoorAnswer =
  | { readonly kind: 'silence' }
  | { readonly kind: 'decision'; readonly event: DoorEvent; readonly decision: Decision }
  | { readonly kind: 'failure'; readonly detail: string };

// Where a step's rows and copies go, and their ISO time.
interface Step {
  readonly runDirectory: string;
  readonly time: string;
}

// A step the guard judges: where its rows go, the run's number of API steps,
// and the guard's verdict on it with commands that name an API key skipped,
// for a step whose claim of an API step finds none left.
interface GuardedStep extends Step {
  readonly apiSteps: number;
  readonly judgeKeySkipped: () => GuardVerdict;
}

const ALLOW: Decision = { kind: 'allow' };
const PLAN_MODE = 'plan';
const ENTER_PLAN_MODE = 'EnterPlanMode';
const EXIT_PLAN_MODE = 'ExitPlanMode';
const QUESTION = 'AskUserQuestion';
// A subagent's handback to its launcher, the way a subagent ends its turn.
const HANDBACK = 'SubagentHandback';
const BASH = 'Bash';
const PERMISSION_REQUEST: DoorEvent = 'PermissionRequest';
const BASH_COMMAND = 'command';
const FILE_PATH_FIELDS: readonly string[] = ['file_path', 'notebook_path'];
// The one cause of a refusal an item can be held on, as the record
// program's hold check reads it in state/get-hold-refusal.ts.
const HOLD_CAUSE: RefuseRow['cause'] = 'size';
const API_STEP = 'api-step';
// The record program the run's model calls through the runner.
const RECORD = 'claude/delegator/afk/record';
const NOT_A_CALL = 'stdin is not a PreToolUse or PermissionRequest call with session_id and '
  + 'tool_name';

// The door's answer to a tool call of the session's active run, for
// PreToolUse and PermissionRequest alike. Outside a run, in an ended run and
// with no data dir it is silence, whatever orchestra's mode; with no state
// directory while the marker says a run is active on the machine, a
// refusal, as the registered command's fallback gives. In a run:
// while the person has switched the session to plan mode the run pauses, so
// ExitPlanMode is refused and every other call is silence; past the
// deadline every call but a subagent's handback is refused, so a subagent
// returns and the model ends its turn, where the Stop hook ends the run;
// EnterPlanMode and ExitPlanMode are refused; a question is
// refused after its question rows, with the record command that answers it;
// a reviewer's Read of a judge diff is allowed after a judge-agent row; every
// other call gets the guard's verdict, its skip and refuse rows and its
// copies, and a command that names an API key runs as an API step while the
// run has one left. A judge launch past the launch limit and a
// subagent's handback (SubagentHandback) pass the guard and are allowed
// here; the launch gate decides the limit.
export function getDoorAnswer(input: Input): DoorAnswer {
  const call = parseDoorCall(input.stdinText);

  if (call === undefined) {
    return { kind: 'failure', detail: NOT_A_CALL };
  }

  const { dataDir } = input;

  if (dataDir === undefined || dataDir === '') {
    return refuseInActiveRun(call, input.pluginDataDir, NO_STATE_DIRECTORY)
      ?? { kind: 'silence' };
  }

  const read = readRunState(dataDir, call.sessionId);

  if (read.kind === 'absent') {
    return { kind: 'silence' };
  }

  if (read.kind === 'invalid') {
    return { kind: 'failure', detail: `${ read.path } is not a run state; the afk door cannot `
      + 'answer this call' };
  }

  if (read.state.endedAt !== undefined) {
    return { kind: 'silence' };
  }

  const decision = decide(call, read.state, { ...input, dataDir });

  return decision === undefined
    ? { kind: 'silence' }
    : { kind: 'decision', event: call.event, decision };
}

// The door's answer to a tool call whose state directory is invalid, for
// why: a refusal while the marker in the plugin's data directory says a run
// is active on the machine, else the failure, which passes the call when no
// run is active.
export function getInvalidStateAnswer(
  input: Pick<Input, 'stdinText' | 'pluginDataDir'>,
  why: string,
): DoorAnswer {
  const call = parseDoorCall(input.stdinText);

  if (call === undefined) {
    return { kind: 'failure', detail: NOT_A_CALL };
  }

  return refuseInActiveRun(call, input.pluginDataDir, why) ?? { kind: 'failure', detail: why };
}

// A refusal of the call while the marker says a run is active on the
// machine, since no run state can be read to judge it, or undefined.
function refuseInActiveRun(
  call: DoorCall,
  pluginDataDir: string | undefined,
  why: string,
): DoorAnswer | undefined {
  if (pluginDataDir === undefined || pluginDataDir === '') {
    return undefined;
  }

  const marker = getActiveMarkerPath(pluginDataDir);
  const decision = deny(doorReasons.stateNotFound(marker, why));

  return existsSync(marker) ? { kind: 'decision', event: call.event, decision } : undefined;
}

function decide(
  call: DoorCall,
  state: RunState,
  input: Input & { readonly dataDir: string },
): Decision | undefined {
  if (call.permissionMode === PLAN_MODE) {
    return call.tool === EXIT_PLAN_MODE ? deny(doorReasons.exitPlanMode) : undefined;
  }

  if (Date.parse(input.time) > Date.parse(state.deadline) && call.tool !== HANDBACK) {
    return deny(doorReasons.deadline);
  }

  if (call.tool === ENTER_PLAN_MODE) {
    return deny(doorReasons.enterPlanMode);
  }

  if (call.tool === EXIT_PLAN_MODE) {
    return deny(doorReasons.exitPlanMode);
  }

  const { runDirectory } = state;

  if (call.tool === QUESTION) {
    const rows = recordQuestions(runDirectory, call.input, input.time);

    return deny(getQuestionReason(getRecordLine(input.dataDir, call.sessionId), rows));
  }

  const step: Step = { runDirectory, time: input.time };
  const item = getJudgeItem(call, runDirectory);

  if (item !== undefined && call.agentId !== undefined) {
    recordJudgeAgent(step, { item, agentId: call.agentId });

    return ALLOW;
  }

  // Where the call runs, the platform, the state directory, the plugin's
  // data dir the run state records and the run, for the tool guard and the
  // Bash guard behind it. Built apart from the call, so it fits a guard that
  // does not take every field yet.
  const context = {
    cwd: call.cwd ?? state.workRoot,
    home: input.home,
    env: input.env,
    platform: input.platform,
    dataDir: input.dataDir,
    pluginDataDir: state.pluginDataDir,
    run: state,
  };
  const judge = (apiKeyCommands: ApiKeyCommands): GuardVerdict => getToolVerdict(
    call.tool,
    call.input,
    { ...context, apiKeyCommands },
  );
  const guarded: GuardedStep = {
    ...step,
    apiSteps: state.apiSteps,
    judgeKeySkipped: () => judge('skip'),
  };

  return answerVerdict(judge(getApiKeyCommands(call, state)), call, guarded);
}

// A Bash command that names an API key passes the guard while the run has
// fewer api-step rows than its API steps; at a permission request, which
// follows the PreToolUse of its call, only when an api-step row holds the
// command, the one that PreToolUse claimed. The rows are read only for a
// Bash call in a run that has API steps. The check command of a finish item
// is never an API step: the finish check guards it, and its hint has the
// model run it once for the skip row the item is held on.
function getApiKeyCommands(call: DoorCall, state: RunState): ApiKeyCommands {
  if (state.apiSteps === 0 || call.tool !== BASH || isFinishCheck(call, state.runDirectory)) {
    return 'skip';
  }

  const steps = readRunRows(state.runDirectory).filter(({ kind }) => kind === API_STEP);
  const isOpen = call.event === PERMISSION_REQUEST
    ? steps.some(({ fields }) => fields.command === describeCall(call))
    : steps.length < state.apiSteps;

  return isOpen ? 'pass' : 'skip';
}

// Whether the call's command, as called, is the check of a command item of
// the run's finish.json; a finish.json absent or of another form names none.
function isFinishCheck(call: DoorCall, runDirectory: string): boolean {
  const finish = readFinishList(runDirectory);
  const command = getBashCommand(call);

  return finish.kind === 'list' && finish.list.items
    .some(({ check }) => check.kind === 'command' && check.command === command);
}

// The guard's verdict as the door's decision: a pass is allowed; a skip and
// a refusal are refused after their row, and the denial names the row only
// where a hold can rest on it, a skip row or a refuse row of cause `size`,
// since a row named on another refusal invites a hold the record
// program refuses; a backup is allowed once its copies and rows are
// written, or refused when the copies pass the limit; a pass or a backup
// that names an API key is allowed only once it claims an API step. A row
// holds a Bash command as it was called with an API key's value masked, and
// a hold is matched against it as a check command or its masked form.
function answerVerdict(verdict: GuardVerdict, call: DoorCall, step: GuardedStep): Decision {
  const { runDirectory, time } = step;

  switch (verdict.kind) {
    case 'pass':
      return verdict.namesApiKey === true ? claimApiStep(call, step) : ALLOW;

    case 'skip': {
      const { guard, reason } = verdict;
      const command = getRowCommand(call) ?? verdict.command;
      const n = appendRunRow(runDirectory, { kind: 'skip', guard, command, reason }, time);

      return deny(doorReasons.row(reason, n));
    }

    case 'refuse': {
      const { guard, cause, reason } = verdict;
      const row = { kind: 'refuse', guard, cause, command: describeCall(call), reason } as const;
      const n = appendRunRow(runDirectory, row, time);

      return deny(cause === HOLD_CAUSE ? doorReasons.row(reason, n) : reason);
    }

    case 'backup': {
      const outcome = backUpPaths(verdict.paths, runDirectory, time);

      if (outcome.kind !== 'copied') {
        return answerVerdict(outcome, call, step);
      }

      return verdict.namesApiKey === true ? claimApiStep(call, step) : ALLOW;
    }
  }
}

// Allows the call after its api-step row, claimed under the record's lock
// while fewer rows than the run's API steps exist; when another call took the
// last one first, answers the guard's verdict with API keys skipped. A
// permission request claims none, as the PreToolUse of its call claimed the
// step it passed on.
function claimApiStep(call: DoorCall, step: GuardedStep): Decision {
  if (call.event === PERMISSION_REQUEST) {
    return ALLOW;
  }

  const { runDirectory, time, apiSteps } = step;
  const row = { kind: API_STEP, command: describeCall(call) } as const;
  const n = appendRunRowWithin(runDirectory, row, { time, limit: apiSteps });

  return n === undefined ? answerVerdict(step.judgeKeySkipped(), call, step) : ALLOW;
}

// A judge-agent row tying the reviewer to the item it reads, unless the
// reviewer's last such row names the item already (a long diff read in
// parts).
function recordJudgeAgent(
  { runDirectory, time }: Step,
  reader: { readonly item: string; readonly agentId: string },
): void {
  const { item, agentId } = reader;
  const last = readRunRows(runDirectory)
    .findLast((row) => row.kind === 'judge-agent' && row.fields.agentId === agentId);

  if (last?.fields.item !== item) {
    appendRunRow(runDirectory, { kind: 'judge-agent', item, agentId }, time);
  }
}

function getQuestionReason(record: string, rows: readonly number[]): string {
  const [row] = rows;

  return rows.length === 1 && row !== undefined
    ? doorReasons.question(doorReasons.decide(record, String(row)))
    : doorReasons.questions(doorReasons.decide(record, '<n>'), rows);
}

// The record program's command line for the session, with absolute paths,
// as the run text gives it.
function getRecordLine(dataDir: string, sessionId: string): string {
  return formatRunCommand(RECORD, [dataDir, sessionId]);
}

// The command of a Bash call exactly as it was called, or undefined for
// another tool.
function getBashCommand({ tool, input }: DoorCall): string | undefined {
  const command = input[BASH_COMMAND];

  return tool === BASH && typeof command === 'string' ? command : undefined;
}

// The command of a Bash call as a row holds it, as it was called with an API
// key's value masked, or undefined for another tool.
function getRowCommand(call: DoorCall): string | undefined {
  const bashCommand = getBashCommand(call);

  return bashCommand === undefined ? undefined : maskApiKeys(bashCommand);
}

// The call as a refuse or api-step row's command: a Bash command as a row
// holds it, a file tool and the path it names, without the content, which
// may be a secret, or else the tool and its input.
function describeCall(call: DoorCall): string {
  const rowCommand = getRowCommand(call);

  if (rowCommand !== undefined) {
    return rowCommand;
  }

  const { tool, input } = call;
  const path = FILE_PATH_FIELDS.map((field) => input[field])
    .find((value) => typeof value === 'string');

  return typeof path === 'string' ? `${ tool } ${ path }` : `${ tool } ${ JSON.stringify(input) }`;
}

function deny(reason: string): Decision {
  return { kind: 'deny', reason };
}
