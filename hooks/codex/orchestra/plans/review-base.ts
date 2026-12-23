import type { GitRun } from '../../../shared/git/run-git.ts';

type Git = (args: readonly string[]) => GitRun;

interface Commit {
  readonly id: string;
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

// A commit is incoming when a remote-tracking branch holds it and the reflog of this checkout
// does not show it was made here. Without a reflog that reaches HEAD no commit is.
export function readSessionCommits(git: Git, revision: string): SessionCommits {
  const range = `${ revision }..HEAD`;
  const commits = lines(git, ['log', '--topo-order', '--reverse', '--format=%H %P', range])
    .map((line) => {
      const [id = '', ...parents] = line.split(' ').filter(Boolean);

      return { id, parents };
    });

  if (commits.length === 0) {
    return { revision, commits, incoming: new Set() };
  }

  const local = new Set(lines(git, ['rev-list', range, '--not', '--remotes']));
  const moves = lines(git, ['log', '--walk-reflogs', '--format=%H %gs', 'HEAD', '--'])
    .map((line) => ({ id: line.split(' ', 1)[0], subject: line.slice(line.indexOf(' ') + 1) }));
  const made = new Set(moves.filter(({ subject }) => !MOVE.test(subject)).map(({ id }) => id));
  const isLogged = moves.some(({ id }) => id === commits.at(-1)?.id);

  return { revision, commits, incoming: new Set(isLogged
    ? commits.map(({ id }) => id).filter((id) => !local.has(id) && !made.has(id)) : []) };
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

  return commits.reduce((base, { id, parents }) =>
    parents[0] === base && settled.get(id) === true ? id : base, revision);
}

function lines(git: Git, args: readonly string[]): string[] {
  const run = git(args);

  return run.status === 0 ? run.stdout.split('\n').filter(Boolean) : [];
}
