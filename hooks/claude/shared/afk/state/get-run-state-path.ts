import { getSettingPath } from '../../../../shared/settings/resolve-setting.ts';

const STATE_NAME = 'afk.json';
const PROMPT_NAME = 'afk-prompt.json';
const LIMIT_RECORD_NAME = 'afk-launch-limit.json';
const ACTIVE_MARKER = 'afk-active';
const RUN_INDEX = 'afk-runs.jsonl';

// The run state of the session: the session's afk.json, at the path
// getSettingPath gives.
export function getRunStatePath(dataDir: string, sessionId: string): string {
  return getSettingPath(dataDir, STATE_NAME, sessionId);
}

// The handover text the prompt hook took as typed: the session's
// afk-prompt.json in autonomia's data directory, not the state directory,
// since the hook and the skill's shell line both get that directory as it
// is, at the path getSettingPath gives.
export function getPromptPath(pluginDataDir: string, sessionId: string): string {
  return getSettingPath(pluginDataDir, PROMPT_NAME, sessionId);
}

// The session's launch limit file as it was before its run set the run's
// limit: the session's afk-launch-limit.json, at the path getSettingPath
// gives.
export function getLimitRecordPath(dataDir: string, sessionId: string): string {
  return getSettingPath(dataDir, LIMIT_RECORD_NAME, sessionId);
}

// The file that exists while a run is active in any session on the machine:
// <dataDir>/afk-active.
export function getActiveMarkerPath(dataDir: string): string {
  return getSettingPath(dataDir, ACTIVE_MARKER);
}

// The index of every run started on the machine, one line per run:
// <dataDir>/afk-runs.jsonl.
export function getRunIndexPath(dataDir: string): string {
  return getSettingPath(dataDir, RUN_INDEX);
}
