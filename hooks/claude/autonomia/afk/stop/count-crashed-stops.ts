import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Target } from '../../../../shared/settings/get-target.ts';
import { getSettingPath, type Leaf } from '../../../../shared/settings/resolve-setting.ts';

// The count of the session's stops in a row the hook crashed on while its
// run was active, beside the run state: the session's afk-stop-crashes, at
// the path getSettingPath gives. Its absence is 0.
export const CRASHES: Leaf = { plugin: 'autonomia', name: 'afk-stop-crashes' };

const COUNT = /^\d+\n?$/u;

// Adds this crash to the session's count and returns the count, this crash
// included, or undefined when the count cannot be read or written or the
// file holds no count.
export function countCrashedStops(target: Target): number | undefined {
  const path = getCrashesPath(target);

  try {
    const last = readCrashes(path);

    if (last === undefined) {
      return undefined;
    }

    const count = last + 1;

    writeFileSync(path, `${ String(count) }\n`);

    return count;
  } catch {
    return undefined;
  }
}

// Sets the session's count to 0, for a stop the hook answered with no crash,
// and never throws, so the answer stands. A count that cannot be removed only
// makes a later crash pass sooner, never block more.
export function resetCrashedStops(target: Target): void {
  try {
    rmSync(getCrashesPath(target), { force: true });
  } catch {
    // The count is left.
  }
}

function getCrashesPath({ dataDir, sessionId }: Target): string {
  return getSettingPath(dataDir, CRASHES, sessionId);
}

// The count the file holds, 0 when there is none, or undefined when the file
// holds something else; a file that exists but cannot be read throws.
function readCrashes(path: string): number | undefined {
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return 0;
    }

    throw error;
  }

  return COUNT.test(text) ? Number(text) : undefined;
}
