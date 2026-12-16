import { createHash } from 'node:crypto';
import { runGit } from '../../../shared/git/run-git.ts';

export interface Change {
  readonly paths: readonly string[];
  readonly text: string;
  readonly tree: string;
}

const MAX_BYTES = 128 * 1024;
const NEARBY_LINES = 32;
const COMPACT_LINES = 3;

export function readChange(cwd: string, env: NodeJS.ProcessEnv, base?: string): Change {
  const git = (args: readonly string[]) => {
    const read = runGit(args, cwd, env);

    if (read.status !== 0) {
      throw new Error('Cannot read the Git diff. Check the worktree and HEAD');
    }

    return read.stdout;
  };
  const head = git(['rev-parse', 'HEAD']);

  if (base !== undefined && !/^[0-9a-f]{7,64}$/i.test(base)) {
    throw new Error('Give the verified base commit id for an independent hunt');
  }

  const range = [base ?? 'HEAD'];
  const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--find-renames'];
  const paths = git([...diff, '--no-renames', '--name-only', '-z', ...range, '--'])
    .split('\0').filter(Boolean);
  const patch = (lines: number) =>
    git([...diff, `--unified=${ String(lines) }`, ...range, '--']);
  const expanded = patch(NEARBY_LINES);
  const text = Buffer.byteLength(expanded) <= MAX_BYTES ? expanded : patch(COMPACT_LINES);

  if (paths.length === 0 || text.trim() === '') {
    throw new Error('The diff is empty. Stage new files before review');
  }

  if (Buffer.byteLength(text) > MAX_BYTES || /^Binary files /m.test(text)) {
    throw new Error('Cannot review an incomplete or binary diff');
  }

  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z'])
    .split('\0').filter((path) => path !== '' && !path.startsWith('.yapus/'));

  if (untracked.length > 0) {
    throw new Error('Untracked files are outside the diff. Stage intended changes first');
  }

  const tree = createHash('sha256').update(head).update(text)
    .update(git(['ls-files', '--stage', '-z']))
    .update(git(['status', '--porcelain=v1', '-z', '--untracked-files=all'])).digest('hex');

  return { paths, text, tree };
}
