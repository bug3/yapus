import { join } from 'node:path';
import type { GuardVerdict } from '../guard/bash/get-bash-verdict.ts';
import { backUpPaths } from '../guard/tools/back-up-paths.ts';
import { getToolVerdict } from '../guard/tools/get-tool-verdict.ts';
import { appendRunRow } from '../record/append-run-row.ts';
import { readRunRows } from '../record/read-run-rows.ts';
import { readRunState, type RunState } from '../state/read-run-state.ts';
import type { RefuseRow } from '../state/run-row-kinds.ts';
import { doorReasons } from './door-reasons.ts';
import { getJudgeItem } from './get-judge-item.ts';
import { type DoorCall, type DoorEvent, parseDoorCall } from './parse-door-call.ts';
import { recordQuestions } from './record-questions.ts';

export interface Input {
  readonly stdinText: string;
  // CLAUDE_PLUGIN_DATA, where the session's run state lives.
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

const ALLOW: Decision = { kind: 'allow' };
const PLAN_MODE = 'plan';
const ENTER_PLAN_MODE = 'EnterPlanMode';
const EXIT_PLAN_MODE = 'ExitPlanMode';
const QUESTION = 'AskUserQuestion';
// A subagent's handback to its launcher (F41), the way a subagent ends its
// turn.
const HANDBACK = 'SubagentHandback';
const BASH = 'Bash';
const BASH_COMMAND = 'command';
const FILE_PATH_FIELDS: readonly string[] = ['file_path', 'notebook_path'];
// The one cause of a refusal an item can be held on (M16, O42), as the
// record program's hold check reads it in record/apply-record.ts.
const HOLD_CAUSE: RefuseRow['cause'] = 'size';
// The runner the plugin's hook commands call, beside the hook tree, and the
// record program the run's model calls through it.
const RUN_SH = join(import.meta.dirname, '..', '..', '..', '..', 'run.sh');
const RECORD = 'claude/delegator/afk/record';
// A word the shell reads as itself, with no quoting.
const PLAIN_WORD = /^[\w./-]+$/u;

// The door's answer to a tool call of the session's active run (W5), for
// PreToolUse and PermissionRequest alike. Outside a run, in an ended run and
// with no data dir it is silence, whatever delegator's mode. In a run:
// while the person has switched the session to plan mode the run pauses, so
// ExitPlanMode is refused and every other call is silence (M9); past the
// deadline every call but a subagent's handback is refused, so a subagent
// returns and the model ends its turn, where the Stop hook ends the run
// (M26); EnterPlanMode and ExitPlanMode are refused; a question is
// refused after its question rows, with the record command that answers it;
// a reviewer's Read of a judge diff is allowed after a judge-agent row; every
// other call gets the guard's verdict, its skip and refuse rows and its
// copies. A judge launch past the launch limit and a
// subagent's handback (SubagentHandback, F41) pass the guard and are allowed
// here; the launch gate decides the limit.
export function getDoorAnswer(input: Input): DoorAnswer {
  const call = parseDoorCall(input.stdinText);

  if (call === undefined) {
    return {
      kind: 'failure',
      detail: 'stdin is not a PreToolUse or PermissionRequest call with session_id and tool_name',
    };
  }

  const { dataDir } = input;

  if (dataDir === undefined || dataDir === '') {
    return { kind: 'silence' };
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

  // Where the call runs, the platform, the plugin's data dir and the run,
  // for the tool guard and the Bash guard behind it. Built apart from the
  // call, so it fits a guard that does not take every field yet.
  const context = {
    cwd: call.cwd ?? state.projectRoot,
    home: input.home,
    env: input.env,
    platform: input.platform,
    dataDir: input.dataDir,
    run: state,
  };

  return answerVerdict(getToolVerdict(call.tool, call.input, context), call, step);
}

// The guard's verdict as the door's decision: a pass is allowed; a skip and
// a refusal are refused after their row, and the denial names the row only
// where a hold can rest on it, a skip row or a refuse row of cause `size`
// (M16, O42), since a row named on another refusal invites a hold the record
// program refuses; a backup is allowed once its copies and rows are
// written, or refused when the copies pass the limit. A row holds a Bash
// command exactly as it was called, since a hold is matched against it.
function answerVerdict(verdict: GuardVerdict, call: DoorCall, step: Step): Decision {
  const { runDirectory, time } = step;

  switch (verdict.kind) {
    case 'pass':
      return ALLOW;

    case 'skip': {
      const { guard, reason } = verdict;
      const command = getBashCommand(call) ?? verdict.command;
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

      return outcome.kind === 'copied' ? ALLOW : answerVerdict(outcome, call, step);
    }
  }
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
  return ['bash', RUN_SH, RECORD, dataDir, sessionId].map(quoteWord).join(' ');
}

function quoteWord(word: string): string {
  return PLAIN_WORD.test(word) ? word : `'${ word.replaceAll("'", "'\\''") }'`;
}

// The command of a Bash call exactly as it was called, or undefined for
// another tool.
function getBashCommand({ tool, input }: DoorCall): string | undefined {
  const command = input[BASH_COMMAND];

  return tool === BASH && typeof command === 'string' ? command : undefined;
}

// The call as a refuse row's command: a Bash command as it was called, a
// file tool and the path it names, without the content, which may be a
// secret, or else the tool and its input.
function describeCall(call: DoorCall): string {
  const bashCommand = getBashCommand(call);

  if (bashCommand !== undefined) {
    return bashCommand;
  }

  const { tool, input } = call;
  const path = FILE_PATH_FIELDS.map((field) => input[field])
    .find((value) => typeof value === 'string');

  return typeof path === 'string' ? `${ tool } ${ path }` : `${ tool } ${ JSON.stringify(input) }`;
}

function deny(reason: string): Decision {
  return { kind: 'deny', reason };
}
