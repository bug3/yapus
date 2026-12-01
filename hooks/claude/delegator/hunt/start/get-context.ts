import { isAbsolute } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { parseStart } from '../../recall/parse-start.ts';
import {
  type BugHunt,
  describeInvalidBugHunt,
  readBugHunt,
} from '../../settings/read-bug-hunt.ts';
import { formatHuntText, NOT_GIVEN } from '../format-hunt-text.ts';

export interface Input {
  readonly stdinText: string;
  // Whether the person switched the session off.
  readonly isOff: boolean;
  // CLAUDE_PLUGIN_DATA, which Claude Code sets for a plugin's hooks.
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
    return makeFailure('CLAUDE_PLUGIN_DATA is not set');
  }

  const inForce = readSwitch(dataDir, sessionId);

  if (inForce.kind === 'failure') {
    return makeFailure(inForce.detail);
  }

  if (inForce.kind === 'off') {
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

type Switch =
  | { readonly kind: BugHunt }
  | { readonly kind: 'failure'; readonly detail: string };

// The bug hunt switch in force for the session, or why it cannot be known:
// an existing file that cannot be read throws.
function readSwitch(dataDir: string, sessionId: string): Switch {
  try {
    const inForce = readBugHunt(dataDir, sessionId);

    return inForce.kind === 'value'
      ? { kind: inForce.value }
      : { kind: 'failure', detail: describeInvalidBugHunt(inForce.path) };
  } catch (error) {
    const detail = `cannot read the bug hunt switch: ${ getFirstLine(error) }`;

    return { kind: 'failure', detail };
  }
}

function makeFailure(detail: string): Context {
  return { kind: 'failure', detail: `${ detail }; ${ NOT_GIVEN }` };
}
