import { type Dirent, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { getAfkDirectory } from '../../state/get-run-directory.ts';
import { parseRunDirectory } from '../../undo/parse-run-directory.ts';

const MISSING = 'ENOENT';

export type FoundRunDirectory =
  | { readonly kind: 'found'; readonly runDirectory: string; readonly name: string }
  | { readonly kind: 'failure'; readonly detail: string };

interface RunDirectory {
  readonly path: string;
  readonly name: string;
}

// The project's run directory /afk undo takes: the one whose name, the last
// part <DD>T<HH-MM-SS>Z_<id>, is the name given, or with no name the newest.
// Only directories of the form <YYYY-MM>/<DD>T<HH-MM-SS>Z_<id> under
// .yapus/afk count, links not followed; the names sort by the run's start.
export function findRunDirectory(
  projectRoot: string,
  name: string | undefined,
): FoundRunDirectory {
  const afkDirectory = getAfkDirectory(projectRoot);
  const runs = listRunDirectories(afkDirectory);
  const run = name === undefined ? runs.at(-1) : runs.find((each) => each.name === name);

  if (run !== undefined) {
    return { kind: 'found', runDirectory: run.path, name: run.name };
  }

  if (runs.length === 0) {
    return {
      kind: 'failure',
      detail: `no run directory under ${ afkDirectory }; this project has no /afk run to undo`,
    };
  }

  const names = runs.map((each) => each.name).reverse().join(', ');

  return {
    kind: 'failure',
    detail: `no run directory is named ${ String(name) }; the runs of this project, newest `
      + `first: ${ names }`,
  };
}

function listRunDirectories(afkDirectory: string): RunDirectory[] {
  return listDirectories(afkDirectory)
    .flatMap((month) => listDirectories(join(afkDirectory, month))
      .map((name) => ({ path: join(afkDirectory, month, name), name })))
    .filter(({ path }) => parseRunDirectory(path) !== undefined)
    .sort((first, second) => compare(first.path, second.path));
}

// The names of the directories in the directory, none when it is missing.
function listDirectories(directory: string): string[] {
  let entries: Dirent[];

  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return [];
    }

    throw error;
  }

  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

function compare(first: string, second: string): number {
  if (first === second) {
    return 0;
  }

  return first < second ? -1 : 1;
}
