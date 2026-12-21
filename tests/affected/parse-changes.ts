import type { Change } from './select-tests.ts';

interface Reading {
  changes: readonly Change[];
  record: readonly string[];
}

// Statuses whose record names two paths, the source first.
const TWO_PATH_STATUSES: readonly string[] = ['R', 'C'];

// The changes of `git diff --name-status -z -M <base>` and the untracked
// paths of `git ls-files -z --others`, both NUL-separated: a deletion stays
// one, a rename names both paths, a type change (T) is a retyping, and every
// other status, a copy and an untracked path among them, is an edit of its
// path. Pure.
export function parseChanges(nameStatus: string, untracked: string): Change[] {
  const { changes } = splitFields(nameStatus).reduce<Reading>((reading, field) => {
    const { changes: read, record } = reading;
    const fields = [...record, field];
    const [status = '', first = '', second] = fields;
    const isTwoPath = TWO_PATH_STATUSES.includes(status.charAt(0));
    const isComplete = isTwoPath ? second !== undefined : fields.length === 2;

    return isComplete
      ? { changes: [...read, toChange(status.charAt(0), first, second ?? first)], record: [] }
      : { changes: read, record: fields };
  }, { changes: [], record: [] });

  return [...changes, ...splitFields(untracked).map((path) => toChange('?', path, path))];
}

function splitFields(listing: string): string[] {
  return listing.split('\0').filter((field) => field !== '');
}

function toChange(letter: string, first: string, last: string): Change {
  if (letter === 'D') {
    return { kind: 'deleted', path: first };
  }

  if (letter === 'T') {
    return { kind: 'retyped', path: first };
  }

  return letter === 'R'
    ? { kind: 'renamed', path: last, previous: first }
    : { kind: 'edited', path: last };
}
