import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The folder of the store layout's declarations in this repository.
export const LAYOUT_DIRECTORY = join(
  import.meta.dirname, '..', '..', '..', 'hooks', 'shared', 'store', 'layout',
);

export const VOCABULARY_FILE = 'vocabulary.json';

export const LEGACY_FILE = 'legacy.json';

const MISSING = 'ENOENT';

// The place files, each read under the name its file takes.
export const PLACE_FILES = {
  machine: 'machine.json',
  project: 'project.json',
  planFolder: 'plan-folder.json',
} as const;

export type PlaceName = keyof typeof PLACE_FILES;

// The parsed JSON of each declaration file, unchecked: check a judges it.
export interface LayoutFiles {
  readonly vocabulary: unknown;
  readonly places: Readonly<Record<PlaceName, unknown>>;
  readonly legacy: unknown;
}

// The declaration files of the directory. A place file that does not exist
// reads as a place with no roots and no collections, and a legacy file that
// does not exist as no legacy shape, so a place declared by a later commit
// is absent until then; any other file that cannot be read or is not JSON
// reads as undefined, which check a rejects.
export function readLayout(directory: string): LayoutFiles {
  return {
    vocabulary: readJson(join(directory, VOCABULARY_FILE), undefined),
    places: {
      machine: readPlace(directory, PLACE_FILES.machine),
      project: readPlace(directory, PLACE_FILES.project),
      planFolder: readPlace(directory, PLACE_FILES.planFolder),
    },
    legacy: readJson(join(directory, LEGACY_FILE), []),
  };
}

function readPlace(directory: string, file: string): unknown {
  return readJson(join(directory, file), { roots: [], collections: [] });
}

function readJson(path: string, absent: unknown): unknown {
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return isMissing(error) ? absent : undefined;
  }

  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === MISSING;
}
