import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Target } from '../../shared/settings/get-target.ts';
import type { SettingChange } from './parse-change.ts';
import { getSettingPath } from '../../../shared/settings/resolve-setting.ts';

// Writes the change's choice as one line to the session's file, or for a
// global change to the global one, making its directory, and returns the path
// written. A file that cannot be written throws.
export function writeSetting(
  target: Target,
  name: string,
  change: SettingChange<string | number>,
): string {
  const { dataDir, sessionId } = target;
  const { choice, isGlobal } = change;
  const path = getSettingPath(dataDir, name, isGlobal ? undefined : sessionId);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ String(choice) }\n`);

  return path;
}
