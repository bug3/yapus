import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// git add -A hashes every changed file of the tree, which in a large
// repository takes longer than a reading command.
const GIT_TIMEOUT_MS = 60000;
const GIT_VARIABLE_PREFIX = 'GIT_';

// The tree id git write-tree gives for a temporary index filled by git add -A
// from the project root: equal for equal trees of tracked and untracked files
// git does not ignore, different after any of them changes. The temporary
// index starts as a copy of the repository's, so a tracked file stays in the
// tree even where an ignore rule matches it and unchanged files are not
// hashed again; the repository's index is left as it is. A git command that
// fails throws with git's first line.
export function getTreeStamp(projectRoot: string): string {
  const env = getEnv(process.env);
  const indexPath = resolve(
    projectRoot,
    runGit(['rev-parse', '--git-path', 'index'], projectRoot, env),
  );
  const tempDirectory = mkdtempSync(join(tmpdir(), 'yapus-stamp-'));
  const tempEnv = { ...env, GIT_INDEX_FILE: join(tempDirectory, 'index') };

  try {
    if (existsSync(indexPath)) {
      copyFileSync(indexPath, tempEnv.GIT_INDEX_FILE);
    }

    runGit(['add', '-A'], projectRoot, tempEnv);

    return runGit(['write-tree'], projectRoot, tempEnv);
  } finally {
    rmSync(tempDirectory, { recursive: true, force: true });
  }
}

// The GIT_* variables a git hook exports would send the calls elsewhere.
function getEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.startsWith(GIT_VARIABLE_PREFIX)),
  );
}

// The trimmed stdout of git run with args in cwd.
function runGit(args: readonly string[], cwd: string, env: NodeJS.ProcessEnv): string {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8', env, timeout: GIT_TIMEOUT_MS });
  const command = `git ${ args.join(' ') }`;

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
