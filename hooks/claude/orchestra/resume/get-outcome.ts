import { recordAgentRow } from '../record-agent-row.ts';
import { parseResume } from './parse-resume.ts';
import {
  NO_STATE_DIRECTORY,
  SET_STATE_DIRECTORY,
} from '../../../shared/state/resolve-state-directory.ts';

export interface Input {
  readonly stdinText: string;
  // The state directory taken from CLAUDE_PLUGIN_DATA.
  readonly dataDir: string | undefined;
  readonly time: string;
}

export type Outcome =
  | { readonly kind: 'recorded' }
  | { readonly kind: 'skipped' }
  | { readonly kind: 'failure'; readonly detail: string };

// Records the resume in stdin as one row, or says why it cannot; a message
// that resumed nothing records nothing, and the hook judges nothing.
export function getOutcome(input: Input): Outcome {
  if (input.dataDir === undefined || input.dataDir === '') {
    return {
      kind: 'failure',
      detail: `${ NO_STATE_DIRECTORY }; ${ SET_STATE_DIRECTORY }`,
    };
  }

  const parsed = parseResume(input.stdinText);

  if (parsed.kind === 'failure') {
    return { kind: 'failure', detail: `${ parsed.reason }; the resume is not recorded` };
  }

  if (parsed.kind === 'none') {
    return { kind: 'skipped' };
  }

  const { resume } = parsed;

  recordAgentRow(input.dataDir, {
    time: input.time,
    hook: 'resume',
    sessionId: resume.sessionId,
    agentId: resume.agentId,
    toolUseId: resume.toolUseId,
  });

  return { kind: 'recorded' };
}
