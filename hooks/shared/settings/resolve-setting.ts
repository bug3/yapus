import { join } from 'node:path';
import { readSettingFile } from './read-setting-file.ts';

export type SettingSource = 'session' | 'global' | 'default';

export type ResolvedSetting<T> =
  | {
    readonly kind: 'value';
    readonly value: T;
    readonly source: SettingSource;
    readonly path: string;
  }
  | { readonly kind: 'invalid'; readonly path: string };

// The plugin that owns a setting or state leaf.
export type Owner = 'autonomia' | 'memento' | 'orchestra';

// A file or folder of the state directory, named with the plugin it belongs to.
export interface Leaf {
  readonly plugin: Owner;
  readonly name: string;
}

export interface Setting<T> extends Leaf {
  readonly parse: (text: string) => T | undefined;
  readonly fallback: T;
}

// The file a setting is written in: the session's <dataDir>/sessions/
// <sessionId>/<plugin>/<name>, or with no session id the global
// <dataDir>/global/<plugin>/<name>.
export function getSettingPath(dataDir: string, leaf: Leaf, sessionId?: string): string {
  const { plugin, name } = leaf;

  return sessionId === undefined
    ? join(dataDir, 'global', plugin, name)
    : join(dataDir, 'sessions', sessionId, plugin, name);
}

// Resolves a setting the person wrote: the session's file <dataDir>/sessions/
// <sessionId>/<plugin>/<name>, else the global file <dataDir>/global/<plugin>/
// <name>, else the fallback.
// The first file that exists decides; an invalid one is returned, never skipped.
// A value carries the path that decided, or for the fallback the global path.
export function resolveSetting<T>(
  dataDir: string,
  sessionId: string,
  setting: Setting<T>,
): ResolvedSetting<T> {
  const { parse, fallback } = setting;
  const candidates = [
    { path: getSettingPath(dataDir, setting, sessionId), source: 'session' },
    { path: getSettingPath(dataDir, setting), source: 'global' },
  ] as const;

  for (const { path, source } of candidates) {
    const file = readSettingFile(path, parse);

    if (file.kind === 'invalid') {
      return { kind: 'invalid', path };
    }

    if (file.kind === 'value') {
      return { kind: 'value', value: file.value, source, path };
    }
  }

  return {
    kind: 'value',
    value: fallback,
    source: 'default',
    path: getSettingPath(dataDir, setting),
  };
}
