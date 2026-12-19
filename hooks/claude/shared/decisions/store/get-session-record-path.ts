import { getSettingPath, type Leaf } from '../../../../shared/settings/resolve-setting.ts';

export const SESSION_RECORD: Leaf = { plugin: 'memento', name: 'record.json' };

// The file in which the decision record's session start names the record
// directory for the session: the session's record.json, at the path
// getSettingPath gives.
export function getSessionRecordPath(dataDir: string, sessionId: string): string {
  return getSettingPath(dataDir, SESSION_RECORD, sessionId);
}
