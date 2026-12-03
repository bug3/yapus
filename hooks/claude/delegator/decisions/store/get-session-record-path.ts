import { getSettingPath } from '../../settings/resolve-setting.ts';

const SESSION_RECORD_NAME = 'record.json';

// The file in which the decision record's session start names the record
// directory for the session: <dataDir>/sessions/<sessionId>_record.json.
export function getSessionRecordPath(dataDir: string, sessionId: string): string {
  return getSettingPath(dataDir, SESSION_RECORD_NAME, sessionId);
}
