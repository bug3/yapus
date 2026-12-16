import { getSettingPath } from '../../../../shared/settings/resolve-setting.ts';

const SESSION_RECORD_NAME = 'record.json';

// The file in which the decision record's session start names the record
// directory for the session: the session's record.json, at the path
// getSettingPath gives.
export function getSessionRecordPath(dataDir: string, sessionId: string): string {
  return getSettingPath(dataDir, SESSION_RECORD_NAME, sessionId);
}
