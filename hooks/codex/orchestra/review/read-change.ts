import { createHash } from 'node:crypto';
import { runGit } from '../../../shared/git/run-git.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { encodeHeaders } from './encode-headers.ts';

export interface Change {
  readonly paths: readonly string[];
  readonly text: string;
  readonly tree: string;
}

const MAX_BYTES = 128 * 1024;
const NEARBY_LINES = 32;
const COMPACT_LINES = 3;
const INCOMPLETE = 'Cannot review an incomplete or binary diff';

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

  let names = 0;
  const paths = output.slice(0, end).split('\0').flatMap((field) => {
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

  return { paths: [...new Set(paths)].sort(), text };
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

  if (base !== undefined && !/^[0-9a-f]{7,64}$/i.test(base)) {
    throw new Error('Give the verified base commit id for an independent hunt');
  }

  const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--find-renames'];
  const patch = (lines: number) => readPatch(git([
    ...diff, '--numstat', '-z', '--patch', `--unified=${ String(lines) }`, base ?? 'HEAD', '--',
  ]));
  const expanded = patch(NEARBY_LINES);
  const { paths, text: raw } = Buffer.byteLength(expanded.text) <= MAX_BYTES
    ? expanded : patch(COMPACT_LINES);
  const text = Buffer.byteLength(raw) > MAX_BYTES ? encodeHeaders(raw) : raw;

  if (Buffer.byteLength(text) > MAX_BYTES
    || /(?:^|\n)(?:Binary files |GIT binary patch\n)/.test(raw)) {
    throw new Error(INCOMPLETE);
  }

  if (git(['ls-files', '--others', '--exclude-standard', '-z']) !== '') {
    throw new Error('Untracked files are outside the diff. Stage changes or ignore local files');
  }

  const tree = createHash('sha256').update(head).update(raw)
    .update(git(['ls-files', '--stage', '-z']))
    .update(git(['status', '--porcelain=v1', '-z', '--untracked-files=all'])).digest('hex');

  return { paths, text, tree };
}
