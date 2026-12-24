import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { spawnWithInput } from '../../../shared/spawn/spawn-with-input.ts';
import { validPath } from '../../session/valid-path.ts';
import { runGit, withoutGitVariables } from '../../../shared/git/run-git.ts';
import { hashText } from '../../../shared/files/hash-text.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { encodeHeaders } from './encode-headers.ts';

export interface Change {
  readonly paths: readonly string[];
  readonly text: string;
  readonly tree: string;
  // What the change is, whether it is staged, unstaged or committed since its base; absent while
  // the index holds another version of a file than the checkout, which the diff does not show.
  readonly content?: string;
}

const MAX_BYTES = 128 * 1024;
const NEARBY_LINES = 32;
const COMPACT_LINES = 3;
const GITLINKS = '--ignore-submodules=dirty';
const STAGE = ['ls-files', '--stage', '-z'] as const;
const STATUS = ['status', '--porcelain=v2', '-z', '--no-renames', '--untracked-files=all',
  GITLINKS] as const;
const PATCH_TIMEOUT_MS = 5000;
const SUBMODULE_TIMEOUT_MS = 5000;
const BINARY = /(?:^|\n)(?:Binary files |GIT binary patch\n)/u;
const INCOMPLETE = 'Cannot review an incomplete or binary diff';

// A sparse checkout normally leaves skip-worktree paths absent.
function hidden(root: string, files: string): boolean {
  return files.split('\0').some((row) => /^[a-z] /.test(row) || (row.startsWith('S ')
    && lstatSync(join(root, row.slice(2)), { throwIfNoEntry: false }) !== undefined));
}

function gitlinks(root: string, index: string): string[] {
  return index.split('\0').filter((entry) => entry.startsWith('160000 ')).flatMap((entry) => {
    let cwd = root;

    // A gitlink or one of its parents can have been replaced by a file or symlink.
    for (const part of entry.slice(entry.indexOf('\t') + 1).split('/')) {
      cwd = join(cwd, part);

      if (lstatSync(cwd, { throwIfNoEntry: false })?.isDirectory() !== true) {
        return [];
      }
    }

    return [cwd];
  });
}

// A gitlink records a commit, never the nested edits that parent ignore settings may hide.
function checkSubmodules(paths: readonly string[], git: (args: readonly string[]) => string) {
  const deadline = performance.now() + SUBMODULE_TIMEOUT_MS;
  const pending = new Set(paths);

  for (const cwd of pending) {
    const path = join(cwd, '.git');

    if (readdirSync(cwd).length === 0) {
      continue;
    }

    const here = ['--no-optional-locks', '-C', cwd, '--git-dir=.git', '--work-tree=.'];

    if (lstatSync(path, { throwIfNoEntry: false }) === undefined || realpathSync(path) !== path
      || git([...here, ...STATUS]) !== ''
      || hidden(cwd, git([...here, 'ls-files', '-v', '-z']))) {
      throw new Error('Cannot review an incomplete, linked or dirty submodule');
    }

    // An unborn checkout can report a clean status without a commit.
    git([...here, 'rev-parse', '--verify', 'HEAD^{commit}']);

    for (const child of gitlinks(cwd, git([...here, ...STAGE]))) {
      pending.add(child);
    }

    if (performance.now() >= deadline) {
      throw new Error('Timed out checking submodules');
    }
  }
}

// With --numstat -z --patch, Git writes the paths and the patch from one diff.
// A rename has no name after the counts and carries two more NUL-delimited fields.
function readPatch(output: string): { paths: string[]; text: string } {
  if (output === '') {
    throw new Error('The diff is empty. Stage new files before review');
  }

  const end = output.indexOf('\0\0');
  const text = output.slice(end + 2);

  if (end < 1 || text.includes('\0') || !text.endsWith('\n') || text.trim() === '') {
    throw new Error(INCOMPLETE);
  }

  return { paths: patchPaths(output.slice(0, end)), text };
}

// Git reads the names from the supplied patch without applying it. A rename's
// numstat names the destination alone, so also read the patch in reverse.
export function readPreparedPatch(
  cwd: string, env: NodeJS.ProcessEnv, { text, tree }: Pick<Change, 'text' | 'tree'>,
): Change {
  if (Buffer.byteLength(text) > MAX_BYTES || !text.endsWith('\n') || text.includes('\0')
    || BINARY.test(text)) {
    throw new Error(INCOMPLETE);
  }

  // With diff.noprefix the header repeats the bare name. For a rename
  // or copy, Git gives both bare names separately in the extended header.
  const headers = text.split(/(?:^|\n)diff --git /u).slice(1);
  const first = headers[0] ?? '';
  const names = first.slice(0, first.indexOf('\n'));
  const moved = /\n(?:rename|copy) from ([^\n]+)\n(?:rename|copy) to ([^\n]+)(?:\n|$)/u.exec(first);
  const isBare = moved === null ? /^(.+) \1$/su.test(names)
    : names === moved.slice(1).join(' ');
  const strip = isBare ? '-p0' : '-p1';
  const paths = [[], ['--reverse']].flatMap((flags) => {
    const read = spawnWithInput('git', ['apply', '--numstat', '-z', strip, ...flags], {
      cwd, env: withoutGitVariables(env), input: text, timeout: PATCH_TIMEOUT_MS,
    });

    if (read.status !== 0 || !isUtf8(read.stdout)) {
      throw new Error(INCOMPLETE);
    }

    const stats = String(read.stdout);

    if (stats.split('\0').length !== headers.length + 1) {
      throw new Error(INCOMPLETE);
    }

    return patchPaths(stats.slice(0, -1));
  });

  if (!paths.every(validPath)) {
    throw new Error(INCOMPLETE);
  }

  return { text, paths: [...new Set(paths)].sort(), tree };
}

function patchPaths(stats: string): string[] {
  let names = 0;
  const paths = stats.split('\0').flatMap((field) => {
    if (names > 0) {
      names--;

      return [field];
    }

    const path = /^\d+\t\d+\t(.*)$/s.exec(field)?.[1];

    // Binary counts are dashes regardless of the language of Git's diagnostics.
    if (path === undefined) {
      throw new Error(INCOMPLETE);
    }

    if (path === '') {
      names = 2;

      return [];
    }

    return [path];
  });

  if (names !== 0 || paths.length === 0) {
    throw new Error(INCOMPLETE);
  }

  return [...new Set(paths)].sort();
}

function diffStart(base: string | undefined): string {
  if (base !== undefined && !/^[0-9a-f]{7,64}$/i.test(base)) {
    throw new Error('Give the verified base commit id for an independent hunt');
  }

  return base ?? 'HEAD';
}

// The paths of the diff that readChange reads, both sides of a rename among them, also of one it
// refuses, such as a binary diff; none when Git cannot read it, which readChange then reports.
export function changedPaths(cwd: string, env: NodeJS.ProcessEnv, base?: string): string[] {
  const read = runGit(['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only',
    '-z', GITLINKS, diffStart(base), '--'], projectIdentity(cwd, env).directory, env);

  return read.status === 0 ? read.stdout.split('\0').filter((path) => path !== '') : [];
}

export function readChange(cwd: string, env: NodeJS.ProcessEnv, base?: string): Change {
  const { directory } = projectIdentity(cwd, env);
  const git = (args: readonly string[]) => {
    const read = runGit(args, directory, env);

    if (read.invalidUtf8 === true) {
      throw new Error(`${ INCOMPLETE }. Check for invalid UTF-8`);
    }

    if (read.status !== 0) {
      throw new Error('Cannot read the Git diff. Check the worktree and HEAD');
    }

    return read.stdout;
  };
  const head = git(['rev-parse', 'HEAD']);
  const from = diffStart(base);

  const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--find-renames',
    '--submodule=short', GITLINKS];
  const patch = (lines: number) => readPatch(git([
    ...diff, '--numstat', '-z', '--patch', `--unified=${ String(lines) }`, from, '--',
  ]));
  const expanded = patch(NEARBY_LINES);
  const { paths, text: raw } = Buffer.byteLength(expanded.text) <= MAX_BYTES
    ? expanded : patch(COMPACT_LINES);
  const text = Buffer.byteLength(raw) > MAX_BYTES ? encodeHeaders(raw) : raw;

  if (Buffer.byteLength(text) > MAX_BYTES
    || BINARY.test(raw)) {
    throw new Error(INCOMPLETE);
  }

  if (git(['ls-files', '--others', '--exclude-standard', '-z']) !== '') {
    throw new Error('Untracked files are outside the diff. Stage changes or ignore local files');
  }

  const index = git(STAGE);
  // A removed gitlink can remain populated at its base or HEAD path. Normal files may
  // replace it, so only the index requires a checkout or an empty directory there.
  const refs = base === undefined ? ['HEAD'] : [base, 'HEAD'];
  const former = refs.flatMap((ref) => gitlinks(directory, git(['ls-tree', '-rz', ref, '--'])))
    .filter((dir) => lstatSync(join(dir, '.git'), { throwIfNoEntry: false }) !== undefined);

  checkSubmodules([...gitlinks(directory, index), ...former], git);
  const status = git(STATUS);

  if (hidden(directory, git(['ls-files', '-v', '-z']))
    || status.split('\0').some((row) => row.startsWith('u '))) {
    throw new Error(`${ INCOMPLETE }. Check hidden or unmerged entries`);
  }

  // A mixed staged/unstaged pointer can disappear entirely from the worktree diff.
  if (status.split('\0').some((row) => /^1 [^.][^.] .... \d{6} 160000 /.test(row))) {
    throw new Error('Resolve the staged and unstaged gitlink changes before review');
  }

  const tree = createHash('sha256').update(head).update(raw).update(index)
    .update(status).digest('hex');

  const isSplit = status.split('\0').some((row) => /^[12] [^.][^.] /.test(row));

  return { paths, text, tree, ...isSplit ? {} : { content: hashText(raw) } };
}
