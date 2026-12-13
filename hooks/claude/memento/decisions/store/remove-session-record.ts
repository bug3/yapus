import { rmSync } from 'node:fs';
import { getSessionRecordPath } from '../../../shared/decisions/store/get-session-record-path.ts';

// Removes the session's record file, so that a file an earlier start of the
// session wrote names no directory once a later start has none. No file is
// no failure; a failure to remove one throws, as writeSessionRecord does.
export function removeSessionRecord(dataDir: string, sessionId: string): void {
  rmSync(getSessionRecordPath(dataDir, sessionId), { force: true });
}
