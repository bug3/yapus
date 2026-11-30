import { readFileSync } from 'node:fs';
import { isRecord } from '../../../../shared/is-record.ts';
import type { RestorePoint } from '../restore-point/record-restore-point.ts';

// The restore point a JSON file holds in the form writeRestorePoint writes;
// throws naming the file when it is not JSON or is of another form, and with
// the error of the read when it cannot be read.
export function readRestorePoint(path: string): RestorePoint {
  let value: unknown;

  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
  }

  const point = parseRestorePoint(value);

  if (point === undefined) {
    throw new Error(`${ path } holds no restore point: branch, head, refs, index, workingTree`);
  }

  return point;
}

// The restore point in a parsed JSON value: index, workingTree and each value
// of refs strings, branch and head strings or left out; undefined otherwise.
export function parseRestorePoint(value: unknown): RestorePoint | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const { branch, head, refs, index, workingTree } = value;
  const isOptional = (field: unknown): field is string | undefined =>
    field === undefined || typeof field === 'string';

  if (
    !isOptional(branch) || !isOptional(head) || !isRefs(refs)
    || typeof index !== 'string' || typeof workingTree !== 'string'
  ) {
    return undefined;
  }

  return { branch, head, refs, index, workingTree };
}

function isRefs(value: unknown): value is Readonly<Record<string, string>> {
  return isRecord(value) && Object.values(value).every((ref) => typeof ref === 'string');
}
