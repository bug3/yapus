import { existsSync } from 'node:fs';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import {
  getSettingPath,
  resolveSetting,
  type ResolvedSetting,
  type Setting,
} from './resolve-setting.ts';

export type BugHunt = 'on' | 'off';

export type BugHuntRead =
  | ResolvedSetting<BugHunt>
  | { readonly kind: 'unreadable'; readonly detail: string };

export const BUG_HUNT: Setting<BugHunt> = {
  name: 'bug-hunt',
  parse: parseBugHunt,
  fallback: 'off',
};

// The bug hunt switch in force for the session: the person's session file
// bug-hunt, at the path getSettingPath gives, else <dataDir>/bug-hunt, else
// off. A file that holds neither on nor off is returned invalid.
export function readBugHunt(dataDir: string, sessionId: string): ResolvedSetting<BugHunt> {
  return resolveSetting(dataDir, sessionId, BUG_HUNT);
}

// The switch in force as readBugHunt reads it, or for a file that exists but
// cannot be read, a failure that names the file and what the person does.
// The session's file decides when it exists, so it is the one named then.
export function tryReadBugHunt(dataDir: string, sessionId: string): BugHuntRead {
  try {
    return readBugHunt(dataDir, sessionId);
  } catch (error) {
    const sessionPath = getSettingPath(dataDir, BUG_HUNT.name, sessionId);
    const path = existsSync(sessionPath) ? sessionPath : getSettingPath(dataDir, BUG_HUNT.name);
    const detail = `cannot read ${ path }: ${ getFirstLine(error) }; the person replaces it `
      + 'with a file that holds on or off';

    return { kind: 'unreadable', detail };
  }
}

// The words for a switch file at path that holds neither on nor off.
export function describeInvalidBugHunt(path: string): string {
  return `${ path } holds no bug hunt state`;
}

function parseBugHunt(text: string): BugHunt | undefined {
  return text === 'on' || text === 'off' ? text : undefined;
}
