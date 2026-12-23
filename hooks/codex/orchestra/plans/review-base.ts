import type { GitRun } from '../../../shared/git/run-git.ts';

type Git = (args: readonly string[]) => GitRun;

interface Commit {
  readonly id: string;
  // The author's time and address, which an amend, a rebase and a cherry-pick keep.
  readonly author: string;
  readonly parents: readonly string[];
}

// The commits since the session's start revision, parents first, and which came from outside.
export interface SessionCommits {
  readonly revision: string;
  readonly commits: readonly Commit[];
  readonly incoming: ReadonlySet<string>;
}

// The reflog lines of a HEAD that moved to a commit that already was. Any other line, also one
// this pattern does not know, says that the commit was made in this checkout.
const MOVE = new RegExp([
  '^(?:clone|checkout|reset): ',
  '^(?:merge|pull)\\b[^:(]*: Fast-forward$',
  '^(?:rebase|pull)\\b[^:(]*\\((?:start|finish)\\): ',
].join('|'));

// since is the session's start in seconds. A commit is incoming when a remote-tracking branch
// holds it and it is not the session's, told by the reflog of this checkout and the author of
// what was made here. No commit is incoming where Git does not answer, where the reflog does
// not reach HEAD, or where a commit made here is gone from HEAD's history: a squash on the
// remote may have landed it under another author time.
export function readSessionCommits(git: Git, revision: string, since: number): SessionCommits {
  const range = `${ revision }..HEAD`;
  const commits = (rows(git, ['log', '--topo-order', '--reverse',
    '--format=%H%x09%at %ae%x09%P', range]) ?? [])
    .map(([id = '', author = '', parents = '']) =>
      ({ id, author, parents: parents.split(' ').filter(Boolean) }));
  const none = { revision, commits, incoming: new Set<string>() };

  if (commits.length === 0) {
    return none;
  }

  const local = rows(git, ['rev-list', range, '--not', '--remotes']);
  const moves = rows(git, ['log', '--walk-reflogs', '--date=unix',
    '--format=%H%x09%gd%x09%at %ae%x09%gs', 'HEAD', '--']);

  if (local === undefined || moves?.some(([id]) => id === commits.at(-1)?.id) !== true) {
    return none;
  }

  const own = new Set(moves.filter(([id, selector = '', , ...subject]) => id !== revision
    && Number(/@\{(\d+)\}$/.exec(selector)?.[1] ?? Infinity) >= since
    && !MOVE.test(subject.join('\t'))).map(([, , author]) => author));
  const held = new Set<string | undefined>(commits.map(({ author }) => author));

  if ([...own].some((author) => !held.has(author))) {
    return none;
  }

  const unsent = new Set(local.map(([id]) => id));

  return { revision, commits, incoming: new Set(commits
    .filter(({ id, author }) => !unsent.has(id) && !own.has(author)).map(({ id }) => id)) };
}

// The commit a review starts from: the last one on the first-parent line from the start revision
// that brings nothing but incoming commits and the finished ones, which had a review of their own.
// Any other commit ends that line, so no commit without a review leaves the diff.
export function reviewBase(
  { revision, commits, incoming }: SessionCommits,
  finished: readonly unknown[] = [],
): string {
  // Parents come first, and a parent outside the range is an ancestor of the start revision.
  const settled = commits.reduce<Map<string, boolean>>((known, { id, parents }) =>
    known.set(id, (incoming.has(id) || (parents.length === 1 && finished.includes(id)))
      && parents.every((parent) => known.get(parent) !== false)), new Map());

  return firstParents(revision, commits).find((id) => settled.get(id) === true) ?? revision;
}

// The first-parent line from HEAD down to the commit after revision, or nothing when the line
// does not lead there.
function firstParents(revision: string, commits: readonly Commit[]): string[] {
  const first = new Map(commits.map(({ id, parents }) => [id, parents[0]]));
  const line: string[] = [];
  let id = commits.at(-1)?.id;

  while (id !== undefined && first.has(id)) {
    line.push(id);
    id = first.get(id);
  }

  return id === revision ? line : [];
}

// The tab-separated fields of each line Git writes, or undefined when it does not finish or
// ends with an error.
function rows(git: Git, args: readonly string[]): string[][] | undefined {
  try {
    const run = git(args);

    return run.status === 0
      ? run.stdout.split('\n').filter(Boolean).map((line) => line.split('\t')) : undefined;
  } catch {
    return undefined;
  }
}
