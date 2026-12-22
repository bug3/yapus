import { countLaunches } from '../../shared/gates/launch/admit-launch.ts';
import { RETURN_WORDS_PATH, readReturnWords } from '../contract/read-return-words.ts';
import {
  type BugHuntRead,
  describeInvalidBugHunt,
  tryReadBugHunt,
} from '../../../shared/settings/read-bug-hunt.ts';
import {
  describeInvalidHybrid,
  tryReadHybrid,
} from '../../../shared/settings/hybrid/read-hybrid.ts';
import { readLimit } from '../../../shared/settings/read-limit.ts';
import { readMode } from '../../../shared/settings/read-mode.ts';
import type { ResolvedSetting } from '../../../shared/settings/resolve-setting.ts';
import { getWaits } from './get-waits.ts';

// The mode, bug hunt, hybrid when not off, launch limit and launches this
// session, with each setting's source. An invalid file or an unreadable switch
// is named in place of the value. After them, the lines
// of the session's background launches that wait at the time now.
export function getStatus(dataDir: string, sessionId: string, now: Date): string {
  const mode = describe(readMode(dataDir, sessionId), 'mode');
  const bugHunt = describeSwitch(tryReadBugHunt(dataDir, sessionId), describeInvalidBugHunt);
  const hybrid = tryReadHybrid(dataDir, sessionId);
  const line = hybrid.kind === 'value' && hybrid.value === 'off'
    ? ''
    : `hybrid: ${ describeSwitch(hybrid, describeInvalidHybrid) }\n`;
  const limit = describe(readLimit(dataDir, sessionId), 'whole number');
  const waits = getWaits({ dataDir, sessionId }, now, readReturnWords(RETURN_WORDS_PATH));

  return `mode: ${ mode }\nbug hunt: ${ bugHunt }\n${ line }launch limit: ${ limit }\n`
    + `launches this session: ${ String(countLaunches(dataDir, sessionId)) }\n${ waits }`;
}

function describeSwitch(read: BugHuntRead, invalid: (path: string) => string): string {
  switch (read.kind) {
    case 'value':
      return `${ read.value } (${ read.source })`;
    case 'invalid':
      return invalid(read.path);
    case 'unreadable':
      return read.detail;
  }
}

function describe<T>(setting: ResolvedSetting<T>, noun: string): string {
  return setting.kind === 'invalid'
    ? `${ setting.path } holds no ${ noun }`
    : `${ String(setting.value) } (${ setting.source })`;
}
