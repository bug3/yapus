import { join } from 'node:path';
import { hashText } from '../../../../shared/files/hash-text.ts';
import { writeRecord } from '../../../../shared/files/write-record.ts';
import type { Fields } from '../../../../shared/files/read-record.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { projectIdentity } from '../../../../shared/history/project-identity.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { isHybridOn } from '../../../../shared/settings/hybrid/is-hybrid-on.ts';
import { isUse } from '../../../orchestra/hybrid/uses.ts';
import { snapshot } from '../../../orchestra/jobs/ledger.ts';
import { readChange } from '../../../orchestra/review/read-change.ts';
import type { Hook } from '../../../session/read-hook.ts';
import { validPath } from '../../../session/valid-path.ts';
import { afkPlaces, holdMarker, programEnv } from '../afk-places.ts';
import { prepareRun } from '../read-session-run.ts';
import { type ProgramInput, runProgram } from '../run-program.ts';
import { toDoorCalls } from './to-door-calls.ts';

// The time all door runs of one hook call share, inside the 60 seconds its
// registration gives it.
const LIMIT_MS = 50000;
const PERMISSION_REQUEST = 'PermissionRequest';
const DENY = 'deny';
const START = 'mcp__yapus_orchestra__start';
const CONTROLS: readonly string[] = [
  'mcp__yapus_orchestra__result', 'mcp__yapus_orchestra__status', 'mcp__yapus_orchestra__cancel',
];
const UNREADABLE_PATCH = 'the afk guard cannot read which files this patch writes, so a run '
  + 'refuses it; send a patch that opens with *** Begin Patch, ends with *** End Patch and names '
  + 'each file on an Add, Update or Delete File line, and write every line that starts with *** '
  + 'as one of those, a Move to line right under its Update File line or *** End of File, with '
  + 'no space before or after the line or its path';
const UNREADABLE_SCOPE = 'the afk guard cannot read the source scope for this Claude task; '
  + 'check the project paths or the complete Git diff and retry';

// The answer of Claude Code's afk door to a Codex PreToolUse or
// PermissionRequest of the session's active run, through each call
// doorCalls makes of it: the first refusal as the door gives it, so a patch
// is refused when any of its paths is; a PermissionRequest's allow as the
// door gives it; no answer for a PreToolUse it allows, which Codex runs as
// called. A patch or Claude task whose paths cannot be read is refused. With no run or an
// ended one, no program runs and nothing is answered; a run state that is not one goes to the
// door, which fails on it. A door run that fails or passes the time limit
// throws, which the hook's registration turns into a block in a repository
// with a Codex run.
export function answerDoor(hook: Hook): Fields | undefined {
  const { env, session } = hook;
  const places = afkPlaces(env);
  const run = prepareRun(places.stateDir, session);

  if (run.kind === 'none' || run.kind === 'ended') {
    return undefined;
  }

  // Only a known Claude job can be read or stopped here, even after the switch goes off.
  // These operations address the local ledger and controller and cannot start another task.
  if (run.kind === 'active' && Date.now() < Date.parse(run.run.deadline)
    && isClaudeControl(hook)) {
    return hook.event === PERMISSION_REQUEST ? { hookSpecificOutput: {
      hookEventName: hook.event, decision: { behavior: 'allow' },
    } } : undefined;
  }

  const release = holdMarker(places, new Date().toISOString());

  try {
    return judgeCalls(hook, run.kind === 'active' ? run.run.runId : undefined);
  } finally {
    release();
  }
}

function isClaudeControl({ input, runtime }: Hook): boolean {
  const { tool_name: name, tool_input: args } = input;

  return typeof name === 'string' && CONTROLS.includes(name) && isRecord(args)
    && typeof args.id === 'string' && snapshot(join(runtime, 'orchestra')).jobs
    .some((job) => job.id === args.id && job.role === 'claude' && isUse(job.use));
}

// Yield the nested-session check before reading the scope. Dispatch checks the current
// login and both switches again before sending the brief.
function* doorCalls(hook: Hook, runId: string | undefined): Generator<Fields | string> {
  const { input, env, session } = hook;
  const args = input.tool_input;

  if (input.tool_name === START && isRecord(args) && args.role === 'claude'
    && isUse(args.use) && isHybridOn(afkPlaces(env).stateDir, session)) {
    yield { ...input, tool_name: 'Bash', tool_input: { command: 'claude -p' } };
    const reads = claudeReads(hook, args);

    if (reads === undefined) {
      yield UNREADABLE_SCOPE;
    } else {
      yield* reads.calls;

      // A denial stops the iterator before it can authorize this snapshot.
      if (reads.tree !== undefined && hook.event === 'PreToolUse') {
        if (typeof input.tool_use_id !== 'string' || runId === undefined) {
          yield UNREADABLE_SCOPE;

          return;
        }

        writeRecord(join(hook.runtime, 'autonomia/claude', hashText(input.tool_use_id)),
          { runId, tree: reads.tree });
      }
    }

    return;
  }

  const calls = toDoorCalls(input);

  if (calls.kind === 'unreadable') {
    yield UNREADABLE_PATCH;
  } else {
    yield* calls.calls;
  }
}

interface Scope {
  readonly paths: readonly string[];
  readonly tree?: string;
}

function claudePaths({ initial, env }: Hook, args: Fields): Scope | undefined {
  const { use, paths, base } = args;

  if (use === 'bug-hunt') {
    return paths !== undefined || (base !== undefined && typeof base !== 'string')
      ? undefined : readChange(initial, env, base);
  }

  if (paths === undefined) {
    return use === 'hands' ? undefined : { paths: [] };
  }

  return Array.isArray(paths) && paths.length > 0
    && paths.every((path: unknown) => typeof path === 'string' && validPath(path))
    ? { paths, tree: hashText(JSON.stringify(paths)) } : undefined;
}

function claudeReads(hook: Hook, args: Fields): {
  readonly calls: readonly Fields[]; readonly tree?: string;
} | undefined {
  const { initial, env, input } = hook;
  let scope: Scope | undefined;
  let directory: string;

  try {
    scope = claudePaths(hook, args);

    if (scope === undefined || scope.paths.length === 0) {
      return scope === undefined ? undefined : { calls: [] };
    }

    ({ directory } = projectIdentity(initial, env));
  } catch {
    return undefined;
  }

  const calls = scope.paths.map((path) => ({
    ...input, tool_name: 'Read', tool_input: { file_path: join(directory, path) },
  }));

  return { calls, ...scope.tree === undefined ? {} : { tree: scope.tree } };
}

function judgeCalls(hook: Hook, runId: string | undefined): Fields | undefined {
  const { env, event, initial } = hook;
  const deadline = Date.now() + LIMIT_MS;
  const programInput = { env: programEnv(env, initial) };
  let answer: Fields | undefined;

  for (const call of doorCalls(hook, runId)) {
    if (typeof call === 'string') {
      return deny(event, call);
    }

    const stdin = JSON.stringify(call);

    answer = askDoor({ ...programInput, stdin, limitMs: Math.max(1, deadline - Date.now()) });

    if (answer !== undefined && isDenial(answer)) {
      return answer;
    }
  }

  return event === PERMISSION_REQUEST ? answer : undefined;
}

// The door's JSON answer to one call, or undefined when it gives none.
function askDoor(input: ProgramInput): Fields | undefined {
  const run = runProgram('door', [], input);

  if (run.kind !== 'exited') {
    throw new Error(`Yapus autonomia's afk door ${ run.kind === 'timeout'
      ? 'passed its time limit' : 'cannot be found' }`);
  }

  if (run.status !== 0) {
    throw new Error(`Yapus autonomia's afk door failed: ${ getFirstLine(run.stderr) }`);
  }

  if (run.stdout.trim() === '') {
    return undefined;
  }

  const answer: unknown = JSON.parse(run.stdout);

  if (!isRecord(answer)) {
    throw new Error('Yapus autonomia\'s afk door answered no JSON object');
  }

  return answer;
}

function isDenial(answer: Fields): boolean {
  const output = answer.hookSpecificOutput;

  if (!isRecord(output)) {
    return false;
  }

  const { decision } = output;

  return output.permissionDecision === DENY || (isRecord(decision) && decision.behavior === DENY);
}

// A refusal in the shape of the event, as the door writes it.
function deny(event: string, reason: string): Fields {
  const output = event === PERMISSION_REQUEST
    ? { hookEventName: event, decision: { behavior: DENY, message: reason } }
    : { hookEventName: event, permissionDecision: DENY, permissionDecisionReason: reason };

  return { hookSpecificOutput: output };
}
