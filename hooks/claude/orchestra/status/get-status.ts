import { countLaunches } from '../../shared/gates/launch/admit-launch.ts';
import { RETURN_WORDS_PATH, readReturnWords } from '../contract/read-return-words.ts';
import {
  type BugHuntRead,
  describeInvalidBugHunt,
  tryReadBugHunt,
} from '../../../shared/settings/read-bug-hunt.ts';
import { readLimit } from '../../../shared/settings/read-limit.ts';
import { readMode } from '../../../shared/settings/read-mode.ts';
import type { ResolvedSetting } from '../../../shared/settings/resolve-setting.ts';
import { getWaits } from './get-waits.ts';

// The four lines of the status: the mode, the bug hunt switch and the launch
// limit in force, each with its source, and the launches the limit counts for
// the session. A file that holds no valid value, or a bug hunt switch file
// that cannot be read, is named in place of the value. After them, the lines
// of the session's background launches that wait at the time now.
export function getStatus(dataDir: string, sessionId: string, now: Date): string {
  const mode = describe(readMode(dataDir, sessionId), 'mode');
  const bugHunt = describeBugHunt(tryReadBugHunt(dataDir, sessionId));
  const limit = describe(readLimit(dataDir, sessionId), 'whole number');
  const waits = getWaits({ dataDir, sessionId }, now, readReturnWords(RETURN_WORDS_PATH));

  return `mode: ${ mode }\nbug hunt: ${ bugHunt }\nlaunch limit: ${ limit }\n`
    + `launches this session: ${ String(countLaunches(dataDir, sessionId)) }\n${ waits }`;
}

// The bug hunt's line, a file that holds no valid value or cannot be read
// named in the words its other readers use.
function describeBugHunt(read: BugHuntRead): string {
  switch (read.kind) {
    case 'value':
      return `${ read.value } (${ read.source })`;
    case 'invalid':
      return describeInvalidBugHunt(read.path);
    case 'unreadable':
      return read.detail;
  }
}

function describe<T>(setting: ResolvedSetting<T>, noun: string): string {
  return setting.kind === 'invalid'
    ? `${ setting.path } holds no ${ noun }`
    : `${ String(setting.value) } (${ setting.source })`;
}
