import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isRecord } from '../../../../shared/is-record.ts';
import type { RestorePoint } from '../../../../shared/afk/restore/record-restore-point.ts';
import {
  OBJECT_ID,
  parseRestorePoint,
} from '../../../../shared/afk/restore/read-restore-point.ts';

// The files in the run directory, beside refs.json, that hold the state the
// last undo replaced, and the state an undo under way replaces until it ends.
export const END_POINT_FILE = 'refs_end.json';

export const NEXT_POINT_FILE = 'refs_next.json';

const MISSING = 'ENOENT';
const STAGING_SUFFIX = '.new';

// The state an undo replaced: its restore point, whose objects git keeps
// under a ref of its own, the name of the directory under backups/ that
// holds the contents it overwrote, the files it put back that did not exist
// before it, which a later undo removes again, and the working tree commit of
// the state it restored, which an earlier version left out.
export interface EndPoint {
  readonly point: RestorePoint;
  readonly backups: string;
  readonly absent: readonly string[];
  readonly restored?: string | undefined;
}

// The end point the file holds; undefined when there is no file. A file that
// cannot be read or is of another form throws naming it.
export function readEndPoint(path: string): EndPoint | undefined {
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return undefined;
    }

    throw error;
  }

  const end = parseEndPoint(text);

  if (end === undefined) {
    throw new Error(`${ path } holds no end point: point, backups, absent`);
  }

  return end;
}

// Writes the end point to the file through a staging file renamed over it,
// so a reader sees the last one or the new one, and returns the path.
export function writeEndPoint(path: string, end: EndPoint): string {
  const staging = `${ path }${ STAGING_SUFFIX }`;

  writeFileSync(staging, `${ JSON.stringify(end, undefined, 2) }\n`);
  renameSync(staging, path);

  return path;
}

function parseEndPoint(text: string): EndPoint | undefined {
  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }

  if (!isRecord(value)) {
    return undefined;
  }

  const point = parseRestorePoint(value.point);
  const { backups, absent, restored } = value;

  return point !== undefined && typeof backups === 'string' && Array.isArray(absent)
    && absent.every((path) => typeof path === 'string')
    && (restored === undefined || (typeof restored === 'string' && OBJECT_ID.test(restored)))
    ? { point, backups, absent, restored }
    : undefined;
}
