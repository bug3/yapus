import { resolveSetting, type ResolvedSetting, type Setting } from './resolve-setting.ts';

export type BugHunt = 'on' | 'off';

export const BUG_HUNT: Setting<BugHunt> = {
  name: 'bug-hunt',
  parse: parseBugHunt,
  fallback: 'off',
};

// The bug hunt switch in force for the session: the person's <dataDir>/
// sessions/<sessionId>.bug-hunt, else <dataDir>/bug-hunt, else off. A file
// that holds neither on nor off is returned invalid.
export function readBugHunt(dataDir: string, sessionId: string): ResolvedSetting<BugHunt> {
  return resolveSetting(dataDir, sessionId, BUG_HUNT);
}

// The words for a switch file at path that holds neither on nor off.
export function describeInvalidBugHunt(path: string): string {
  return `${ path } holds no bug hunt state`;
}

function parseBugHunt(text: string): BugHunt | undefined {
  return text === 'on' || text === 'off' ? text : undefined;
}
