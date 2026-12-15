import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import {
  getRestorePointRef,
} from '../../../../../../hooks/claude/autonomia/afk/restore-point/get-restore-point-ref.ts';
import {
  recordRestorePoint,
} from '../../../../../../hooks/claude/autonomia/afk/restore-point/record-restore-point.ts';
import {
  writeRestorePoint,
} from '../../../../../../hooks/claude/autonomia/afk/restore-point/write-restore-point.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { type AfkRun, makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const LANDING = 'landing';

// A run whose work lands in a linked worktree apart from its work root.
export interface LandingRun extends AfkRun {
  // The real path of the worktree, as git worktree list gives it.
  readonly landingRoot: string;
}

// A run of makeAfkRun, handed over, with a linked worktree on the branch
// opened after the handover at the commit the work root has checked out.
export function makeLandingRun(t: TestContext, branch: string): LandingRun {
  const run = makeAfkRun(t);

  recordHandover(run);

  return { ...run, landingRoot: addLandingWorktree(t, run, branch) };
}

// Hands the run over as /afk does: records the restore point of its work
// root under the run's restore point ref, a copy of each branch and tag
// among it, and writes it to refs.json in the run directory.
export function recordHandover(run: AfkRun): void {
  const point = recordRestorePoint(run.workRoot, getRestorePointRef(run.state.runId));

  writeRestorePoint(run.state.runDirectory, point);
}

// A linked worktree of the run's repository, in a temporary directory, on
// the new branch opened at the commit the run's work root has checked out;
// returns the worktree's real path, as git worktree list gives it. The
// directory is removed when the test ends.
export function addLandingWorktree(t: TestContext, run: AfkRun, branch: string): string {
  const path = join(makeTempDir(t), LANDING);

  runGit(['worktree', 'add', '--quiet', '-b', branch, path], run.workRoot);

  return realpathSync(path);
}
