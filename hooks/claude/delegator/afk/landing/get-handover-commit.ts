import type { RestorePoint } from '../restore-point/record-restore-point.ts';

// The commit the run was handed over at: the commit HEAD named then, or with
// no commit then the index commit, a root commit, so a count of the commits
// since takes in every commit either way.
export function getHandoverCommit(point: RestorePoint): string {
  return point.head ?? point.index;
}
