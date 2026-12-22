import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Target } from '../../../shared/settings/get-target.ts';
import { isHybridOn } from '../../../shared/settings/hybrid/is-hybrid-on.ts';

export const PLACES = ['discussion', 'write-plan', 'run', 'direction', 'hunt'] as const;

type Place = typeof PLACES[number];

// The text of places/<place>.md without its last line break while the mode is
// on in the session, else ''. A missing text throws.
export function getHybridLines(target: Target, place: Place): string {
  if (!isHybridOn(target.dataDir, target.sessionId)) {
    return '';
  }

  return readFileSync(join(import.meta.dirname, 'places', `${ place }.md`), 'utf8').trimEnd();
}
