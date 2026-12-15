import { existsSync } from 'node:fs';
import { getActiveMarkerPath } from '../../../shared/afk/state/get-run-state-path.ts';
import { readRunState } from '../../../shared/afk/state/read-run-state.ts';
import { doorReasons } from './door-reasons.ts';
import { type DoorCall, type DoorEvent, parseDoorCall } from './parse-door-call.ts';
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
export async function getDoorAnswer(input: Input): Promise<DoorAnswer> {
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

  // Loaded only here, so a call outside an active run never loads the guards,
  // backups, rows and questions; a load that fails is the hook's crash.
  const { decideDoorCall } = await import('./decide-door-call.ts');
  const decision = decideDoorCall(call, read.state, { ...input, dataDir });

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

function deny(reason: string): Decision {
  return { kind: 'deny', reason };
}
