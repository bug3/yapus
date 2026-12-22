import { posix } from 'node:path';
import { type PlanRow, toPlanId } from '../../../../shared/plans/read-plan-rows.ts';
import type { SessionLaunch } from '../../state/read-session-launches.ts';

// The plan's rows at a stop: untold when no launch names a plan id among its
// tags, since then no row can be told started; else the rows Status reads as
// done and the rows ready while nobody builds them.
export type ReadyWork =
  | { readonly kind: 'untold' }
  | {
    readonly kind: 'read';
    readonly done: readonly PlanRow[];
    readonly ready: readonly PlanRow[];
  };

// The rows ready and unstarted among the plan's rows, given the launches of
// the run since its start. A row is started when a launch names its id among
// its tags. A row is ready when it is open and not started, every id it waits
// for is a row Status reads as done, its files are known, and none of its
// files is, or has as a prefix or is a prefix of, a file of a started row
// that is not done or of a row read as ready before it in the plan's order,
// so the rows ready at once never share a file; a started row that is not
// done with unknown files makes no row ready. Reads nothing but its
// arguments.
export function getReadyWork(
  rows: readonly PlanRow[],
  launches: readonly SessionLaunch[],
): ReadyWork {
  const started = new Set(launches.flatMap(({ tags }) => tags.flatMap((tag) => {
    const id = toPlanId(tag);

    return id === undefined ? [] : [id];
  })));

  if (started.size === 0) {
    return { kind: 'untold' };
  }

  const done = rows.filter(({ state }) => state === 'done');
  const doneIds = new Set(done.map(({ id }) => id));
  const building = rows.filter(({ id, state }) => started.has(id) && state !== 'done');

  if (building.some(({ files }) => files === undefined)) {
    return { kind: 'read', done, ready: [] };
  }

  const busy = building.flatMap(({ files }) => files ?? []);
  const ready: PlanRow[] = [];

  for (const row of rows) {
    const { id, state, waitsFor, files } = row;

    if (
      state === 'open'
      && !started.has(id)
      && waitsFor.every((wait) => doneIds.has(wait))
      && files?.every((path) => !busy.some((other) => isOverlap(path, other))) === true
    ) {
      ready.push(row);
      busy.push(...files);
    }
  }

  return { kind: 'read', done, ready };
}

// Whether two files are one, or one is a prefix of the other, as a glob cut
// at its first * is of every path it matches, each in its normal form
// (toNormal).
function isOverlap(path: string, other: string): boolean {
  const [one, two] = [toNormal(path), toNormal(other)];

  return one.startsWith(two) || two.startsWith(one);
}

// A file as the plan writes it, relative to the project root, with no ./
// before it, no empty or . or .. step inside it and a cut glob's last slash
// kept, so ./x.ts and x.ts are one file; the root itself is empty, a prefix
// of every file.
function toNormal(path: string): string {
  const normal = posix.normalize(path);

  return normal === '.' || normal === './' ? '' : normal;
}
