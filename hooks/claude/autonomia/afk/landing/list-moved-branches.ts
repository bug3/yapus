import { runGit } from '../../../../shared/git/run-git.ts';
import { getRestorePointRef } from '../restore-point/get-restore-point-ref.ts';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';
import { type BranchPlace, readPlaces } from './read-places.ts';

// Where a branch other than the work root's own is.
export type MovedPlace = Exclude<BranchPlace, { readonly kind: 'root' }>;

export interface MovedBranch {
  // The short name.
  readonly name: string;
  readonly place: MovedPlace;
  // The commits its tip holds that its base does not.
  readonly commits: number;
}

// What the caller already read: the commit HEAD named at the handover, and
// the branch the run's work root has checked out, empty when HEAD is detached.
interface Handover {
  readonly commit: string;
  readonly rootBranch: string;
}

const NOWHERE: MovedPlace = { kind: 'none' };
const BRANCHES = 'refs/heads/';
// The restore point's copy of a branch, under the point's ref.
const COPIES = '/heads/';
const SUCCESS = 0;

// The branches under refs/heads/ whose tip differs from their copy under the
// run's restore point ref or that have none, in the order of git
// for-each-ref, the work root's own branch left out; each with its place by
// git worktree list and the count of its commits since its base: its copy when
// it has one, else the handover commit. Git runs with env in the run's work
// root; a git command that fails throws; reads only.
export function listMovedBranches(
  state: RunState,
  handover: Handover,
  env: NodeJS.ProcessEnv,
): MovedBranch[] {
  const git = (args: readonly string[]): string => runGitIn(state.workRoot, args, env);
  const tips = readRefs(git, BRANCHES);
  const copies = readRefs(git, `${ getRestorePointRef(state.runId) }${ COPIES }`);
  const places = readPlaces(git(['worktree', 'list', '--porcelain']), handover.rootBranch);

  return [...tips]
    .filter(([name, tip]) => copies.get(name) !== tip)
    .flatMap(([name]) => {
      const place = places.get(name) ?? NOWHERE;

      if (place.kind === 'root') {
        return [];
      }

      const base = copies.get(name) ?? handover.commit;
      const count = git(['rev-list', '--count', `${ base }..${ BRANCHES }${ name }`]);

      return [{ name, place, commits: Number(count) }];
    });
}

// The object each ref under the prefix names, by its name after the prefix.
function readRefs(git: (args: readonly string[]) => string, prefix: string): Map<string, string> {
  const lines = git(['for-each-ref', '--format=%(refname) %(objectname)', prefix]);

  return new Map(lines.split('\n').filter((line) => line !== '').map((line) => {
    const space = line.lastIndexOf(' ');

    return [line.slice(prefix.length, space), line.slice(space + 1)];
  }));
}

// The trimmed stdout of git run with args and env in root; any exit but 0
// throws.
function runGitIn(root: string, args: readonly string[], env: NodeJS.ProcessEnv): string {
  const run = runGit(args, root, env);

  if (run.status !== SUCCESS) {
    throw new Error(`git ${ args.join(' ') } in ${ root }: exit ${ String(run.status) }`);
  }

  return run.stdout.trim();
}
