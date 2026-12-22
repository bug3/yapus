import { existsSync } from 'node:fs';
import { getFirstLine } from '../../get-first-line.ts';
import {
  getSettingPath,
  resolveSetting,
  type ResolvedSetting,
  type Setting,
} from '../resolve-setting.ts';

export type Hybrid = 'on' | 'off';

export type HybridRead =
  | ResolvedSetting<Hybrid>
  | { readonly kind: 'unreadable'; readonly detail: string };

export const HYBRID: Setting<Hybrid> = {
  plugin: 'orchestra',
  name: 'hybrid',
  parse: parseHybrid,
  fallback: 'off',
};

// The hybrid switch in force for the session: the person's session file
// hybrid, at the path getSettingPath gives, else the global one, else
// off. A file that holds neither on nor off is returned invalid.
export function readHybrid(dataDir: string, sessionId: string): ResolvedSetting<Hybrid> {
  return resolveSetting(dataDir, sessionId, HYBRID);
}

// The switch in force as readHybrid reads it, or for a file that exists but
// cannot be read, a failure that names the file and what the person does.
// The session's file decides when it exists, so it is the one named then.
export function tryReadHybrid(dataDir: string, sessionId: string): HybridRead {
  try {
    return readHybrid(dataDir, sessionId);
  } catch (error) {
    const sessionPath = getSettingPath(dataDir, HYBRID, sessionId);
    const path = existsSync(sessionPath) ? sessionPath : getSettingPath(dataDir, HYBRID);
    const detail = `cannot read ${ path }: ${ getFirstLine(error) }; the person replaces it `
      + 'with a file that holds on or off';

    return { kind: 'unreadable', detail };
  }
}

// The words for a switch file at path that holds neither on nor off.
export function describeInvalidHybrid(path: string): string {
  return `${ path } holds no hybrid state`;
}

function parseHybrid(text: string): Hybrid | undefined {
  return text === 'on' || text === 'off' ? text : undefined;
}
