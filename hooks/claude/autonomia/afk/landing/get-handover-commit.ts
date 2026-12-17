import { join } from 'node:path';
import type { RestorePoint } from '../../../../shared/afk/restore/record-restore-point.ts';
import { RUN_FILES } from '../../../../shared/afk/get-run-directory.ts';
import { readRestorePoint } from '../../../../shared/afk/restore/read-restore-point.ts';

// The commit the run was handed over at: the commit HEAD named then, or with
// no commit then the index commit, a root commit, so a count of the commits
// since takes in every commit either way.
export function getHandoverCommit(point: RestorePoint): string {
  return point.head ?? point.index;
}

// The handover commit of the restore point in refs.json of the run
// directory; throws as readRestorePoint does when the file cannot be read or
// holds no restore point.
export function readHandoverCommit(runDirectory: string): string {
  return getHandoverCommit(readRestorePoint(join(runDirectory, RUN_FILES.refs)));
}
