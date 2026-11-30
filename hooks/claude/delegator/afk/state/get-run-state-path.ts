import { getSettingPath } from '../../settings/resolve-setting.ts';

const STATE_NAME = 'afk.json';
const PROMPT_NAME = 'afk-prompt.json';
const ACTIVE_MARKER = 'afk-active';

// The run state of the session: <dataDir>/sessions/<sessionId>.afk.json.
export function getRunStatePath(dataDir: string, sessionId: string): string {
  return getSettingPath(dataDir, STATE_NAME, sessionId);
}

// The handover text the prompt hook took as typed:
// <dataDir>/sessions/<sessionId>.afk-prompt.json.
export function getPromptPath(dataDir: string, sessionId: string): string {
  return getSettingPath(dataDir, PROMPT_NAME, sessionId);
}

// The file that exists while a run is active in any session on the machine:
// <dataDir>/afk-active.
export function getActiveMarkerPath(dataDir: string): string {
  return getSettingPath(dataDir, ACTIVE_MARKER);
}
