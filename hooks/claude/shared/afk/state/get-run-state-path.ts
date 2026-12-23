import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { getSettingPath, type Leaf } from '../../../../shared/settings/resolve-setting.ts';
import { isStateOfRun, readRunLink } from './read-run-link.ts';

export const STATE: Leaf = { plugin: 'autonomia', name: 'afk.json' };

export const PROMPT: Leaf = { plugin: 'autonomia', name: 'afk-prompt.json' };

export const LIMIT_RECORD: Leaf = { plugin: 'autonomia', name: 'afk-launch-limit.json' };

export const ACTIVE_MARKER: Leaf = { plugin: 'autonomia', name: 'afk-active' };

export const RUN_INDEX: Leaf = { plugin: 'autonomia', name: 'afk-runs.jsonl' };

// The run state of the session: the session's afk.json, at the path
// getSettingPath gives; without one, the afk.json of the earlier session
// whose run this session goes on with, while that file still holds the run
// the session's link names.
export function getRunStatePath(dataDir: string, sessionId: string): string {
  const own = getSettingPath(dataDir, STATE, sessionId);
  const link = existsSync(own) ? undefined : readRunLink(dataDir, sessionId);

  if (link === undefined) {
    return own;
  }

  const linked = getSettingPath(dataDir, STATE, link.session);

  return isStateOfRun(linked, link.runId) ? linked : own;
}

// The handover text the prompt hook took as typed: the session's
// afk-prompt.json in autonomia's data directory, not the state directory,
// since the hook and the skill's shell line both get that directory as it
// is: <pluginDataDir>/sessions/<sessionId>_afk-prompt.json.
export function getPromptPath(pluginDataDir: string, sessionId: string): string {
  return join(pluginDataDir, 'sessions', `${ sessionId }_${ PROMPT.name }`);
}

// The session's launch limit file as it was before its run set the run's
// limit: the session's afk-launch-limit.json, at the path getSettingPath
// gives.
export function getLimitRecordPath(dataDir: string, sessionId: string): string {
  return getSettingPath(dataDir, LIMIT_RECORD, sessionId);
}

// The file that exists while a run is active in any session on the machine:
// <pluginDataDir>/afk-active, which the plugin's hooks.json tests too.
export function getActiveMarkerPath(pluginDataDir: string): string {
  return join(pluginDataDir, ACTIVE_MARKER.name);
}

// The index of every run started on the machine, one line per run: the
// global afk-runs.jsonl, at the path getSettingPath gives.
export function getRunIndexPath(dataDir: string): string {
  return getSettingPath(dataDir, RUN_INDEX);
}
