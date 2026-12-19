import { type Dirent, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  getAfkDirectory,
  getRunName,
  RUN_HARNESS,
} from '../../../../../shared/afk/get-run-directory.ts';
import { isRunIndexed, readRunIndex } from '../../../../shared/afk/run-index/read-run-index.ts';
import { getNotStartedHereRefusal } from '../../undo/get-active-refusal.ts';
import { parseRunDirectory } from '../../undo/parse-run-directory.ts';

const MISSING = 'ENOENT';

export type FoundRunDirectory =
  | { readonly kind: 'found'; readonly runDirectory: string; readonly name: string }
  | { readonly kind: 'failure'; readonly detail: string };

interface RunDirectory {
  readonly path: string;
  readonly name: string;
  readonly runId: string;
}

// The project's run directory /afk undo takes: the one whose name, the last
// two parts <id>/<DD>T<HH-MM-SS>Z, is the name given, or with no name the
// newest. Only directories of the form claude/<YYYY-MM>/<id>/<DD>T<HH-MM-SS>Z
// under .yapus/afk are run directories, links not followed, and of those only one
// an entry of the machine's run index names is taken or listed, so a planted
// directory never stands in front of a run started here. A run directory no
// entry names gets the undo's own refusal; the names sort by the run's start.
export function findRunDirectory(
  dataDir: string,
  projectRoot: string,
  name: string | undefined,
): FoundRunDirectory {
  const afkDirectory = getAfkDirectory(projectRoot);
  const all = listRunDirectories(afkDirectory);
  const index = readRunIndex(dataDir);
  const runs = all.filter((run) => isRunIndexed(index, run.path, run.runId));
  const run = name === undefined ? runs.at(-1) : runs.find((each) => each.name === name);

  if (run !== undefined) {
    return { kind: 'found', runDirectory: run.path, name: run.name };
  }

  if (all.length === 0) {
    return {
      kind: 'failure',
      detail: `no run directory under ${ afkDirectory }; this project has no /afk run to undo`,
    };
  }

  // A directory of the name, or with no name the newest, that no entry
  // names; or a name no directory has when no run here was started.
  const unindexed = name === undefined ? all.at(-1) : all.find((each) => each.name === name);

  if (unindexed !== undefined || runs.length === 0) {
    return { kind: 'failure', detail: getNotStartedHereRefusal(unindexed?.name ?? String(name)) };
  }

  const names = runs.map((each) => each.name).reverse().join(', ');

  return {
    kind: 'failure',
    detail: `no run directory is named ${ String(name) }; the runs of this project, newest `
      + `first: ${ names }`,
  };
}

// Every run directory of the project with its run id, by the run's start.
function listRunDirectories(afkDirectory: string): RunDirectory[] {
  const runs = join(afkDirectory, RUN_HARNESS);

  return listDirectories(runs)
    .flatMap((month) => listDirectories(join(runs, month))
      .flatMap((session) => listDirectories(join(runs, month, session))
        .flatMap((stamp) => {
          const path = join(runs, month, session, stamp);
          const runId = parseRunDirectory(path)?.runId;

          return runId === undefined ? [] : [{ path, name: getRunName(path), runId }];
        })))
    .sort((first, second) => compare(first.runId + first.path, second.runId + second.path));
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
