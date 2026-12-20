import { describeSession } from '../../shared/handoff/describe-session.ts';
import { readIntent } from '../../shared/handoff/read-intent.ts';
import { projectIdentity } from '../../shared/history/project-identity.ts';
import { readMode } from '../../shared/settings/read-mode.ts';
import type { Fields } from '../../shared/files/read-record.ts';
import { codexStateRoot } from '../../shared/store/layout/machine-store.ts';
import type { Hook } from '../session/read-hook.ts';
import { context } from '../session/run-hook.ts';
import { capture } from './capture.ts';
import { typed } from '../session/prompt-proof.ts';
import { recall } from './recall.ts';
import { NO_QUOTE, recordBox } from './record-box.ts';

export function remember(hook: Hook, time = new Date().toISOString()): Fields | undefined {
  const { session, event, input, initial, env } = hook;
  const mode = readMode(codexStateRoot(env), session);

  if (event === 'SessionEnd' || (mode.kind === 'value' && mode.value === 'off')
    || input.agent_id !== undefined) {
    return undefined;
  }

  const isReply = event === 'UserPromptSubmit' && typeof input.prompt === 'string'
    && /^\s*<send_user_message_question_reply\b/iu.test(input.prompt);
  const isLater = event === 'PostToolUse' && input.tool_name === 'request_user_input_async';

  if (isReply || isLater) {
    return context(event, NO_QUOTE);
  }

  if (event === 'PostToolUse' && input.tool_name === 'request_user_input') {
    return context(event, recordBox(hook, projectIdentity(initial, env).primary, time));
  }

  if (event === 'PostToolUse' && input.tool_name !== 'apply_patch') {
    return undefined;
  }

  const project = projectIdentity(initial, env);
  const path = capture(hook, project.primary, time);

  if (event === 'SessionStart') {
    return context(event, recall(hook, project, path));
  }

  if (event === 'UserPromptSubmit' && typed(input)) {
    const query = readIntent(input.prompt);

    if (query !== undefined) {
      const handoff = describeSession(initial, {
        ...query, exclude: { client: 'codex', session },
      }, env);

      return context(event, handoff ?? 'No Yapus match. Use memento:handoff for local history.');
    }
  }

  return undefined;
}
