import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getCallerGitEnv } from './get-caller-git-env.ts';

// git add -A hashes every changed file of the tree, which in a large
// repository takes longer than a reading command.
const GIT_TIMEOUT_MS = 60000;
const MICROS_PER_SECOND = 1_000_000;
const NANOS_PER_MICRO = 1000n;

// GIT_INDEX_FILE alone still lets Git create and expire sharedindex files in
// the live Git directory. Scratch commands must neither expire those files
// nor introduce volatile filesystem-monitor tokens into a cache comparison.
export const PRIVATE_INDEX = [
  '-c', 'core.splitIndex=false', '-c', 'splitIndex.sharedIndexExpire=never',
  '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'index.threads=1',
] as const;

// Dates round to milliseconds. Keep the exact nanoseconds in the receipt and
// round down on filesystems where utimes cannot reproduce the original value.
export function setIndexTime(path: string, nanoseconds: bigint): void {
  const micros = Number(nanoseconds / NANOS_PER_MICRO);
  const stamp = nanoseconds < 0n
    ? new Date(Math.floor(Number(nanoseconds) / 1e6)) : micros / MICROS_PER_SECOND;

  utimesSync(path, stamp, stamp);

  if (statSync(path, { bigint: true }).mtimeNs > nanoseconds) {
    const earlier = micros > 0 ? (micros - 1) / MICROS_PER_SECOND
      : new Date(Math.floor(Number(nanoseconds) / 1e6) - 1);

    utimesSync(path, earlier, earlier);

    if (statSync(path, { bigint: true }).mtimeNs > nanoseconds) {
      throw new Error('Cannot preserve the Git index time. Check the filesystem');
    }
  }
}

// The tree id git write-tree gives for a temporary index filled by git add -A
// from the project root: equal for equal trees of tracked and untracked files
// git does not ignore, different after any of them changes. git runs with the
// caller's git configuration, so the ignore rules are the person's own. The
// temporary index starts as a copy of the repository's, so a tracked file
// stays in the tree even where an ignore rule matches it and unchanged files
// are not hashed again; the repository's index is left as it is. The copy
// is no newer than the source or the capture: with a later time, git takes a file rewritten at
// the same size in the second the index was written as unchanged (20 of 20
// such files, git 2.56). A git command that fails throws with git's first
// line.
export function getTreeStamp(projectRoot: string): string {
  return getStamp(projectRoot, 'working-tree');
}

// write-tree can create or rewrite the index even without a preceding add.
export function getIndexStamp(projectRoot: string): string {
  return getStamp(projectRoot, 'index');
}

function getStamp(projectRoot: string, source: 'index' | 'working-tree'): string {
  const env = getCallerGitEnv(process.env);
  const indexPath = resolve(
    projectRoot,
    runGit(['rev-parse', '--git-path', 'index'], projectRoot, env),
  );
  const tempDirectory = mkdtempSync(join(tmpdir(), 'yapus-stamp-'));
  const tempEnv = { ...env, GIT_INDEX_FILE: join(tempDirectory, 'index') };

  try {
    const index = statSync(indexPath, { bigint: true, throwIfNoEntry: false });

    if (index !== undefined) {
      copyFileSync(indexPath, tempEnv.GIT_INDEX_FILE);
      const now = statSync(tempDirectory, { bigint: true }).mtimeNs;

      setIndexTime(tempEnv.GIT_INDEX_FILE, index.mtimeNs < now ? index.mtimeNs : now);
    }

    if (source === 'working-tree') {
      runGit(['add', '-A'], projectRoot, tempEnv);
    }

    // Updating one path can leave a stale cached subtree for a sibling in
    // either the staged index or the working copy.
    return runGit(['write-tree', '--ignore-cache-tree'], projectRoot, tempEnv);
  } finally {
    rmSync(tempDirectory, { recursive: true, force: true });
  }
}

// The trimmed stdout of git run with args in cwd.
function runGit(args: readonly string[], cwd: string, env: NodeJS.ProcessEnv): string {
  const invocation = env.GIT_INDEX_FILE === undefined ? args : [...PRIVATE_INDEX, ...args];
  const run = spawnSync('git', invocation, {
    cwd, encoding: 'utf8', env, timeout: GIT_TIMEOUT_MS,
    // See hooks/shared/git/run-git.ts.
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // Claude's refusal and report text identify the operation without scratch options.
  const command = args[0] === 'write-tree' ? 'git write-tree' : `git ${ args.join(' ') }`;

  if (run.error !== undefined) {
    throw new Error(`${ command }: ${ run.error.message }`);
  }

  if (run.status !== 0) {
    const cause = run.stderr.split('\n')[0] ?? '';
    const ending = run.signal ?? `exit ${ String(run.status) }`;

    throw new Error(`${ command } in ${ cwd }: ${ cause === '' ? ending : cause }`);
  }

  return run.stdout.trim();
}
