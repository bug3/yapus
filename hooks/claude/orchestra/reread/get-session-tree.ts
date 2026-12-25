import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { runGitWithin, withoutGitVariables } from '../../../shared/git/run-git.ts';
import { readAddedFiles } from './read-added-files.ts';

// What all git calls of one hook may take together. Past it the hook gives
// up, so that no session starts or ends slowly for it.
const LIMIT_MS = 4000;

// A larger file is no text someone wrote in one change; git shows it as binary.
export const MAX_FILE_BYTES = 1024 * 1024;

// The files that stand while a merge, a rebase or a cherry-pick is under way.
const UNDER_WAY = [
  'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply',
] as const;
// The hooks run at every start and end of a session, in a repository that may
// be anyone's, so git starts no program the repository's own config names and
// writes nothing. A clean filter alone still runs, as in any git status.
const QUIET = [
  '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false',
  '-c', 'core.quotePath=false', '-c', `core.bigFileThreshold=${ String(MAX_FILE_BYTES) }`,
] as const;
// Set in the environment and not as an option, which git before 2.45 refuses:
// a partial clone fetches no missing object while a session starts or ends.
const NO_FETCH = { GIT_NO_LAZY_FETCH: '1' } as const;
// A submodule holds no text of its own to count, and to look into one git runs
// there under the submodule's config.
const DIFF = [
  'diff', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--no-renames',
] as const;
// The reflog lines of a commit made in this checkout: none of a merge, and of
// a rebase the replayed commits alone.
const MADE_HERE = new RegExp([
  '^commit(?: \\((?:amend|cherry-pick|revert)\\))?: ',
  '^(?:cherry-pick|revert): ',
  '^rebase\\b[^:(]*\\((?:pick|continue|reword|edit|squash|fixup)\\): ',
].join('|'), 'u');
const AMEND = 'commit (amend): ';

// The work tree a session works in, read by git.
export interface SessionTree {
  readonly root: string;
  // Whether what the tree holds is half of a merge or a rebase.
  readonly isUnderWay: boolean;
  // What git prints for the arguments; throws when it fails or time is up.
  readonly read: (args: readonly string[]) => string;
}

// The tree the directory lies in, or undefined outside git and before the
// first commit, where there is nothing to count from.
export function getSessionTree(
  directory: string,
  env: NodeJS.ProcessEnv,
): SessionTree | undefined {
  const end = performance.now() + LIMIT_MS;
  const run = (args: readonly string[], cwd: string) => {
    const left = Math.floor(end - performance.now());

    if (left <= 0) {
      throw new Error(`git took over ${ String(LIMIT_MS) } ms`);
    }

    try {
      return runGitWithin(left, (all) => ({ ...withoutGitVariables(all), ...NO_FETCH }))(
        [...QUIET, ...args],
        cwd,
        env,
      );
    } catch (error) {
      // The message holds every argument, and those may name thousands of files.
      const cause = getFirstLine(error).split(': ').at(-1) ?? '';

      throw new Error(`git ${ args[0] ?? '' }: ${ cause }`, { cause: error });
    }
  };

  if (!existsSync(directory)) {
    return undefined;
  }

  const places = run(['rev-parse', '--show-toplevel', '--absolute-git-dir'], directory);
  const [root = '', gitDirectory = ''] = places.stdout.split('\n');
  const head = places.status === 0 && root !== ''
    ? run(['rev-parse', '--verify', '--quiet', 'HEAD'], root) : undefined;

  if (head?.status !== 0) {
    return undefined;
  }

  return {
    root,
    isUnderWay: UNDER_WAY.some((name) => existsSync(join(gitDirectory, name))),
    read: (args) => {
      const { status, stdout, stderr } = run(args, root);

      if (status !== 0) {
        throw new Error(`git ${ args[0] ?? '' }: ${ stderr.trim() }`);
      }

      return stdout;
    },
  };
}

// The id of the commit the tree stands on.
export function getHead(tree: SessionTree): string {
  return tree.read(['rev-parse', 'HEAD']).trim();
}

// The files git knows that differ from HEAD.
export function getDirtyPaths(tree: SessionTree): string[] {
  return readPaths(tree, ['HEAD']);
}

export function getNewPaths(tree: SessionTree): string[] {
  return splitNames(tree.read(['ls-files', '--others', '--exclude-standard', '-z']));
}

// One commit the session made and the files it changed on its base: the commit
// before it, or for an amend the commit it replaced.
export interface OwnCommit {
  readonly id: string;
  readonly base: string;
  readonly paths: readonly string[];
}

// The commits made in this checkout since the time, in seconds, oldest first,
// that HEAD, a branch, also a remote's, or a tag still holds: one that a reset or a rewrite
// replaced is gone, and what it held stands in the next one or in the tree.
// What a pull, a merge or a checkout brings in is made elsewhere. A rebase
// keeps a commit's author, time and subject, so where a branch still holds the
// commit it replayed, the first of the two alone counts.
export function getOwnCommits(tree: SessionTree, seconds: number): OwnCommit[] {
  const made = getMadeCommits(tree, seconds);

  if (made.length === 0) {
    return [];
  }

  const held = new Set(tree.read(['rev-list', `--max-age=${ String(seconds) }`,
    'HEAD', '--branches', '--tags', '--remotes', '--']).split('\n'));
  const bases = new Map<string, string>();
  const seen = new Set<string>();

  return made.flatMap(({ id, key, replaced }) => {
    const base = replaced === undefined ? `${ id }^` : bases.get(replaced) ?? replaced;

    bases.set(id, base);

    if (!held.has(id) || seen.has(key)) {
      return [];
    }

    seen.add(key);

    return [{ id, base, paths: readPaths(tree, [base, id]) }];
  });
}

interface MadeCommit {
  readonly id: string;
  // What a rebase keeps of a commit.
  readonly key: string;
  // The commit an amend took the place of.
  readonly replaced: string | undefined;
}

// Every commit the reflog of the checkout names as made since the time, oldest
// first.
function getMadeCommits(tree: SessionTree, seconds: number): MadeCommit[] {
  const entries = tree.read(['log', '--walk-reflogs', '--date=unix',
    '--format=%H%x09%gd%x09%at%x09%ae %s%x09%gs', 'HEAD', '--'])
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [id = '', selector = '', author = '', subject = '', ...move] = line.split('\t');

      return {
        id,
        time: Number(/@\{(\d+)\}$/u.exec(selector)?.[1] ?? 0),
        author: Number(author),
        key: `${ author } ${ subject }`,
        move: move.join('\t'),
      };
    });

  return entries
    .map((entry, index) => ({
      ...entry,
      replaced: entry.move.startsWith(AMEND) ? entries[index + 1]?.id : undefined,
    }))
    .filter(({ time, author, move, replaced }) => time >= seconds && MADE_HERE.test(move)
      && (author >= seconds || replaced !== undefined))
    .toReversed();
}

// The text of each file at the commit, by its path. A path the commit does not
// hold is left out; one that is binary or too large has no text.
export function readTexts(
  tree: SessionTree,
  commit: string,
  paths: readonly string[],
): Map<string, string | undefined> {
  if (paths.length === 0) {
    return new Map();
  }

  // Shown as a change from a tree that holds nothing, the files of a commit
  // come in one call, each as one block of added lines.
  const empty = tree.read(['hash-object', '-t', 'tree', '/dev/null']).trim();

  return readAddedFiles(tree.read([...DIFF, '--no-color', '--unified=0',
    '--src-prefix=a/', '--dst-prefix=b/', empty, commit, '--', ...paths]));
}

function readPaths(tree: SessionTree, commits: readonly string[]): string[] {
  return splitNames(tree.read([...DIFF, '--name-only', '-z', ...commits, '--']));
}

function splitNames(text: string): string[] {
  return text.split('\0').filter((name) => name !== '');
}
