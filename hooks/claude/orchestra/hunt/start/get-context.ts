import { isAbsolute } from 'node:path';
import { parseStart } from '../../../shared/recall/parse-start.ts';
import {
  describeInvalidBugHunt, tryReadBugHunt,
} from '../../../../shared/settings/read-bug-hunt.ts';
import { formatHuntText, NOT_GIVEN } from '../format-hunt-text.ts';
import { NO_STATE_DIRECTORY } from '../../../../shared/state/resolve-state-directory.ts';

export interface Input {
  readonly stdinText: string;
  // Whether the person switched the session off.
  readonly isOff: boolean;
  // The state directory taken from CLAUDE_PLUGIN_DATA.
  readonly dataDir: string | undefined;
  // CLAUDE_PROJECT_DIR, the directory the session was opened in.
  readonly projectRoot: string | undefined;
}

export type Context =
  | { readonly kind: 'output'; readonly json: string }
  | { readonly kind: 'silence' }
  | { readonly kind: 'failure'; readonly detail: string };

// The SessionStart output that gives the bug hunt's session text with this
// session's count command while the bug hunt switch in force is on. A
// session switched off or a switch that is off is silence, so nothing is
// loaded. A switch file that holds neither on nor off, or cannot be read, is
// a failure. Reads the switch and the session text; writes nothing.
export function getContext(input: Input): Context {
  if (input.isOff) {
    return { kind: 'silence' };
  }

  const parsed = parseStart(input.stdinText);

  if (parsed.kind === 'failure') {
    return makeFailure(parsed.reason);
  }

  const { dataDir, projectRoot } = input;
  const { sessionId } = parsed.start;

  if (dataDir === undefined || dataDir === '') {
    return makeFailure(NO_STATE_DIRECTORY);
  }

  const inForce = tryReadBugHunt(dataDir, sessionId);

  // The reader's line already ends with the person's next step, so it takes
  // no second one from makeFailure.
  if (inForce.kind === 'unreadable') {
    return { kind: 'failure', detail: inForce.detail };
  }

  if (inForce.kind === 'invalid') {
    return makeFailure(describeInvalidBugHunt(inForce.path));
  }

  if (inForce.value === 'off') {
    return { kind: 'silence' };
  }

  // A relative project root would resolve against the count's working
  // directory.
  if (projectRoot === undefined || !isAbsolute(projectRoot)) {
    return makeFailure('CLAUDE_PROJECT_DIR is not an absolute path');
  }

  const hunt = formatHuntText({ dataDir, sessionId, projectRoot });

  if (hunt.kind === 'failure') {
    return hunt;
  }

  const hookSpecificOutput = {
    hookEventName: 'SessionStart',
    additionalContext: hunt.text.trimEnd(),
  };

  return { kind: 'output', json: JSON.stringify({ hookSpecificOutput }) };
}

function makeFailure(detail: string): Context {
  return { kind: 'failure', detail: `${ detail }; ${ NOT_GIVEN }` };
}
