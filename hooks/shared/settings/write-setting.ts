import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Target } from './get-target.ts';
import type { SettingChange } from './parse-change.ts';
import { getSettingPath, type Leaf } from './resolve-setting.ts';

// Writes the change's choice as one line to the session's file, or for a
// global change to the global one, making its directory, and returns the path
// written. A file that cannot be written throws.
export function writeSetting(
  target: Target,
  leaf: Leaf,
  change: SettingChange<string | number>,
): string {
  const { dataDir, sessionId } = target;
  const { choice, isGlobal } = change;
  const path = getSettingPath(dataDir, leaf, isGlobal ? undefined : sessionId);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ String(choice) }\n`);

  return path;
}
