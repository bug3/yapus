import { getSettingPath, type Leaf } from '../../../../shared/settings/resolve-setting.ts';

export const STATE: Leaf = { plugin: 'autonomia', name: 'afk.json' };

export const PROMPT: Leaf = { plugin: 'autonomia', name: 'afk-prompt.json' };

export const LIMIT_RECORD: Leaf = { plugin: 'autonomia', name: 'afk-launch-limit.json' };

export const ACTIVE_MARKER: Leaf = { plugin: 'autonomia', name: 'afk-active' };

export const RUN_INDEX: Leaf = { plugin: 'autonomia', name: 'afk-runs.jsonl' };

// The run state of the session: the session's afk.json, at the path
// getSettingPath gives.
export function getRunStatePath(dataDir: string, sessionId: string): string {
  return getSettingPath(dataDir, STATE, sessionId);
}

// The handover text the prompt hook took as typed: the session's
// afk-prompt.json in autonomia's data directory, not the state directory,
// since the hook and the skill's shell line both get that directory as it
// is, at the path getSettingPath gives.
export function getPromptPath(pluginDataDir: string, sessionId: string): string {
  return getSettingPath(pluginDataDir, PROMPT, sessionId);
}

// The session's launch limit file as it was before its run set the run's
// limit: the session's afk-launch-limit.json, at the path getSettingPath
// gives.
export function getLimitRecordPath(dataDir: string, sessionId: string): string {
  return getSettingPath(dataDir, LIMIT_RECORD, sessionId);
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
