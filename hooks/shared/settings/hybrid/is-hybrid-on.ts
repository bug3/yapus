import { readHybrid } from './read-hybrid.ts';
import { readMode } from '../read-mode.ts';

// Whether orchestra and its hybrid mode are both on in the session; a file
// that cannot be read or holds no state counts as off.
export function isHybridOn(dataDir: string, sessionId: string): boolean {
  try {
    const hybrid = readHybrid(dataDir, sessionId);

    if (hybrid.kind !== 'value' || hybrid.value === 'off') {
      return false;
    }

    const mode = readMode(dataDir, sessionId);

    return mode.kind === 'value' && mode.value === 'on';
  } catch {
    return false;
  }
}
