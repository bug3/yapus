import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { getSessionRecordPath } from '../../../shared/decisions/store/get-session-record-path.ts';

export type SessionRecord =
  | { readonly kind: 'directory'; readonly directory: string }
  | { readonly kind: 'missing'; readonly path: string }
  | { readonly kind: 'failure'; readonly detail: string };

const MISSING = 'ENOENT';

// The record directory the decision record's session start wrote for the
// session: missing with the path when there is no file, a failure with its
// detail when the file cannot be read, is not JSON or names no absolute
// recordDirectory. The caller names the path: the details this reader writes
// leave it out, and a read failure's detail is the system's message, which
// may hold it.
export function readSessionRecord(dataDir: string, sessionId: string): SessionRecord {
  const path = getSessionRecordPath(dataDir, sessionId);
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return isMissing(error)
      ? { kind: 'missing', path }
      : { kind: 'failure', detail: getFirstLine(error) };
  }

  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    return { kind: 'failure', detail: 'the file is not JSON' };
  }

  const directory = isRecord(value) ? value.recordDirectory : undefined;

  return typeof directory === 'string' && isAbsolute(directory)
    ? { kind: 'directory', directory }
    : { kind: 'failure', detail: 'the file names no absolute recordDirectory' };
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === MISSING;
}
