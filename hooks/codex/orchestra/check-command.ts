import { resolve } from 'node:path';
import type { Fields } from '../../shared/files/read-record.ts';
import { getVerdict } from '../../shared/gh/get-verdict.ts';
import { isRecord } from '../../shared/is-record.ts';
import { codexStateRoot } from '../../shared/store/layout/machine-store.ts';
import type { Hook } from '../session/read-hook.ts';
import { deny } from '../session/run-hook.ts';
import { readMode } from '../../shared/settings/read-mode.ts';
import { eventRules } from './event-rules.ts';
import { stopReview } from './plans/stop-review.ts';
import { getStaleRefusal } from './jobs/get-stale-refusal.ts';
import { observeProposal } from './jobs/observe-proposal.ts';
import { observeTool } from './jobs/observe-tool.ts';
import { settingRequest } from './commands/setting-request.ts';
import {
  isNative, isNativeSpawn, isNativeStop, nativeRole, reconcileNative,
} from './native-role.ts';
import { register } from './register.ts';

// The calls that read or end a job, a dive among them, and never launch one.
const CONTROLS: readonly string[] = ['status', 'result', 'cancel', 'reconnect'];

export async function checkCommand(hook: Hook): Promise<Fields | undefined> {
  const { input, home, env } = hook;
  const tool = input.tool_input;

  // A failed spawn brings no hook of its own, so the parent's next hook frees its place.
  const refusal = await reconcileNative(hook);

  if (refusal !== undefined) {
    return refusal;
  }

  if (hook.event === 'UserPromptSubmit') {
    settingRequest(hook);

    return undefined;
  }

  if (hook.event === 'PreToolUse' && input.tool_name === 'Bash' && isRecord(tool)
    && typeof tool.command === 'string' && tool.command.includes('gh')) {
    const cwd = resolve(String(input.cwd), typeof tool.workdir === 'string' ? tool.workdir : '.');
    const verdict = await getVerdict(tool.command, cwd, { home, env });

    if (verdict.kind === 'refuse') {
      return deny(verdict.reason);
    }
  }

  // A switch change after admission must not strand a native reservation.
  if (hook.event === 'SubagentStart' || hook.event === 'SubagentStop'
    || (hook.event === 'PostToolUse'
      && (isNativeSpawn(input.tool_name) || isNativeStop(input.tool_name)))) {
    return nativeRole(hook);
  }

  if (hook.event === 'PreToolUse' && isNative(input.tool_name)) {
    return register(hook);
  }

  const mode = readMode(codexStateRoot(env), hook.session);

  if (mode.kind === 'value' && mode.value === 'off') {
    // A worker that was running when the switch went off stays readable and cancellable.
    // Registration itself passes a tool of any other server.
    const isControl = hook.event === 'PreToolUse' && typeof input.tool_name === 'string'
      && CONTROLS.includes(input.tool_name.split('__').at(-1) ?? '');

    return isControl ? register(hook) : undefined;
  }

  if (hook.event === 'PreToolUse') {
    const stale = getStaleRefusal(hook);

    if (stale !== undefined) {
      return deny(stale);
    }
  }

  if (hook.event === 'PreToolUse' || hook.event === 'PostToolUse') {
    observeProposal(hook);
  }

  if (hook.event === 'PostToolUse') {
    observeTool(hook);

    return eventRules(hook);
  }

  if (hook.event === 'Stop' || hook.event === 'SessionStart') {
    const review = stopReview(hook);

    if (review !== undefined) {
      return review;
    }
  }

  return register(hook) ?? eventRules(hook);
}
