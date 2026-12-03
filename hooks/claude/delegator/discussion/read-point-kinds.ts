import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { isRecord } from '../../../shared/is-record.ts';

const POINT_KINDS_PATH = join(import.meta.dirname, 'point-kinds.json');

// The form of a kind id, which an agreement's point line names after its id.
export const KIND_ID_FORM = '[a-z]+(?:-[a-z]+)*';

const KIND_ID = new RegExp(`^${ KIND_ID_FORM }$`, 'u');

// A kind of point a build may need the person for, the text that tells the
// main agent what it covers, and whether an agreed point of it names its
// evidence.
export interface PointKind {
  readonly id: string;
  readonly text: string;
  readonly evidence: boolean;
}

export type ReadPointKinds =
  | { readonly kind: 'kinds'; readonly kinds: readonly PointKind[] }
  | { readonly kind: 'failure'; readonly detail: string };

// The point kinds in the JSON file at path, in its order, or why they cannot
// be read: a file that is not an array of kinds, a duplicate id or an id
// outside the form is a failure.
export function readPointKinds(path = POINT_KINDS_PATH): ReadPointKinds {
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return { kind: 'failure', detail: `cannot read ${ path }: ${ getFirstLine(error) }` };
  }

  let kinds: unknown;

  try {
    kinds = JSON.parse(text);
  } catch {
    return { kind: 'failure', detail: `${ path } is not JSON` };
  }

  if (!Array.isArray(kinds) || !kinds.every(isPointKind)) {
    return {
      kind: 'failure',
      detail: `${ path } does not hold an array of kinds with an id, a text and an evidence flag`,
    };
  }

  const badId = kinds.find((kind) => !KIND_ID.test(kind.id));

  if (badId !== undefined) {
    return { kind: 'failure', detail: `${ path } holds the id ${ JSON.stringify(badId.id) }` };
  }

  const ids = kinds.map((kind) => kind.id);
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);

  if (duplicate !== undefined) {
    return { kind: 'failure', detail: `${ path } holds the id ${ duplicate } twice` };
  }

  return {
    kind: 'kinds',
    kinds: kinds.map((kind) => ({ id: kind.id, text: kind.text, evidence: kind.evidence })),
  };
}

function isPointKind(kind: unknown): kind is PointKind {
  return isRecord(kind)
    && typeof kind.id === 'string'
    && typeof kind.text === 'string'
    && typeof kind.evidence === 'boolean';
}
