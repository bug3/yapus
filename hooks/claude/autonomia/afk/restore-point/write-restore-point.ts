import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUN_FILES } from '../../../shared/afk/state/get-run-directory.ts';
import type { RestorePoint } from './record-restore-point.ts';

// Writes the restore point as JSON to refs.json in the run directory, which
// must exist, and returns the file's path. An absent branch or head is left
// out of the file.
export function writeRestorePoint(runDirectory: string, point: RestorePoint): string {
  const path = join(runDirectory, RUN_FILES.refs);

  writeFileSync(path, `${ JSON.stringify(point, undefined, 2) }\n`);

  return path;
}
