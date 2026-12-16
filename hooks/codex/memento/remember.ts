import { describeSession } from '../../shared/handoff/describe-session.ts';
import { readIntent } from '../../shared/handoff/read-intent.ts';
import { settingsRoot } from '../../shared/history/machine-root.ts';
import { projectIdentity } from '../../shared/history/project-identity.ts';
import { readMode } from '../../shared/settings/read-mode.ts';
import type { Fields } from '../../shared/files/read-record.ts';
import type { Hook } from '../session/read-hook.ts';
import { context } from '../session/run-hook.ts';
import { capture } from './capture.ts';
import { typed } from '../session/prompt-proof.ts';
import { recall } from './recall.ts';

export function remember(hook: Hook, time = new Date().toISOString()): Fields | undefined {
  const { session, event, input, home, initial, env } = hook;
  const mode = readMode(settingsRoot(home), session);

  if (event === 'SessionEnd' || (mode.kind === 'value' && mode.value === 'off')
    || input.agent_id !== undefined || (event === 'PostToolUse'
      && input.tool_name !== 'apply_patch')) {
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
