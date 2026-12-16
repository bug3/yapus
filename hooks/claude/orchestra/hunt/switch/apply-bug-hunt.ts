import { isAbsolute } from 'node:path';
import type { SettingChange } from '../../../../shared/settings/parse-change.ts';
import {
  BUG_HUNT,
  type BugHunt,
  describeInvalidBugHunt,
  tryReadBugHunt,
} from '../../../../shared/settings/read-bug-hunt.ts';
import { readMode } from '../../../../shared/settings/read-mode.ts';
import { writeSetting } from '../../../../shared/settings/write-setting.ts';
import { formatHuntText, type HuntTarget, NOT_GIVEN } from '../format-hunt-text.ts';

const MODE_OFF = 'orchestra is off in this session, so the bug hunt text is not given';
const NOT_ABSOLUTE = `CLAUDE_PROJECT_DIR is not an absolute path; ${ NOT_GIVEN }`;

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
// text cannot be made, and the failure then starts with the first line.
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

  // A relative project root would resolve against the count's working
  // directory. Main refuses one for on before the write; off --global under a
  // session file that reads on reaches here with one.
  if (!isAbsolute(target.projectRoot)) {
    return { kind: 'failure', detail: `${ first }; ${ NOT_ABSOLUTE }` };
  }

  const hunt = formatHuntText(target);

  return hunt.kind === 'text'
    ? { kind: 'text', text: `${ first }\n${ hunt.text }` }
    : { kind: 'failure', detail: `${ first }; ${ hunt.detail }` };
}
