import type { SettingChange } from '../../settings/parse-change.ts';
import {
  BUG_HUNT,
  type BugHunt,
  describeInvalidBugHunt,
  tryReadBugHunt,
} from '../../settings/read-bug-hunt.ts';
import { readMode } from '../../settings/read-mode.ts';
import { writeSetting } from '../../settings/write-setting.ts';
import { formatHuntText, type HuntTarget } from '../format-hunt-text.ts';

const MODE_OFF = 'delegator is off in this session, so the bug hunt text is not given';

export type Applied =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

// Writes the switch to the session's file, or to the global one, and returns
// a first line naming the file and the switch now in force for the session
// with its source, then for on the session text with this session's count
// command. A switch file that holds neither on nor off is named instead, with
// no session text; one that cannot be read is a failure. In a session
// switched off the first line says the text is not given, as the
// session-start hook gives none there. The switch is written even when the
// text cannot be made.
export function applyBugHunt(target: HuntTarget, change: SettingChange<BugHunt>): Applied {
  const { dataDir, sessionId } = target;
  const path = writeSetting({ dataDir, sessionId }, BUG_HUNT.name, change);
  const inForce = tryReadBugHunt(dataDir, sessionId);

  if (inForce.kind === 'unreadable') {
    return { kind: 'failure', detail: inForce.detail };
  }

  if (inForce.kind === 'invalid') {
    return { kind: 'text', text: `wrote ${ path }; ${ describeInvalidBugHunt(inForce.path) }\n` };
  }

  const first = `wrote ${ path }; this session's bug hunt is ${ inForce.value } `
    + `(${ inForce.source })`;

  if (inForce.value === 'off') {
    return { kind: 'text', text: `${ first }\n` };
  }

  // The rule of isSessionOff, by which the session-start hook gives no text:
  // text given here would be gone after a compaction, /clear or resume.
  const mode = readMode(dataDir, sessionId);

  if (mode.kind === 'value' && mode.value === 'off') {
    return { kind: 'text', text: `${ first }; ${ MODE_OFF }\n` };
  }

  const hunt = formatHuntText(target);

  return hunt.kind === 'text'
    ? { kind: 'text', text: `${ first }\n${ hunt.text }` }
    : { kind: 'failure', detail: `${ first }; ${ hunt.detail }` };
}
