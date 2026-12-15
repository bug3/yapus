import { readFileSync } from 'node:fs';
import { isRecord } from '../../../../shared/is-record.ts';
import type { RestorePoint } from '../restore-point/record-restore-point.ts';
import type { Git } from './get-git.ts';
import { readRefsUnder } from './move-refs.ts';

const REFS = 'refs/';
const HEADS = 'refs/heads/';
const KEPT_REFS = [HEADS, 'refs/tags/'];
// An ASCII control character, space or DEL, which git check-ref-format
// refuses in every ref name.
// eslint-disable-next-line no-control-regex -- the control characters are the point.
const UNSAFE_NAME = /[\u0000-\u0020\u007f]/u;
// A full object id: SHA-1 or SHA-256 in hex.
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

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

// Why the point a file of the run directory holds cannot be trusted, which
// a repository someone else prepared could have planted: a ref name not
// under refs/heads/ or refs/tags/ or holding an ASCII control character,
// space or DEL, a branch git check-ref-format refuses, a
// value that is not a full object id, or a value that differs from the refs
// git keeps under kept (kept/index, kept/working-tree, kept/heads/<name>,
// kept/tags/<name>) and from the parent of the index commit, which is the
// head. Undefined when the point matches them all.
export function getPointRefusal(git: Git, point: RestorePoint, kept: string): string | undefined {
  const names = Object.keys(point.refs);
  const values = [point.index, point.workingTree, ...Object.values(point.refs)];
  const odd = names.find((name) =>
    !KEPT_REFS.some((prefix) => name.startsWith(prefix)) || UNSAFE_NAME.test(name))
    ?? values.find((value) => !OBJECT_ID.test(value))
    ?? (point.head !== undefined && !OBJECT_ID.test(point.head) ? point.head : undefined);

  if (odd !== undefined) {
    return `it names ${ JSON.stringify(odd) }, not a branch, a tag or an object id`;
  }

  if (point.branch !== undefined && (
    !point.branch.startsWith(HEADS)
    || git.read(['check-ref-format', point.branch]).status !== 0
  )) {
    return `its branch ${ JSON.stringify(point.branch) } is not a branch name git accepts`;
  }

  return getKeptMismatch(git, point, kept);
}

// Where the point differs from the refs git keeps for it; undefined when it
// does not.
function getKeptMismatch(git: Git, point: RestorePoint, kept: string): string | undefined {
  const refs = readRefsUnder(git, kept);
  const copies = new Map([...refs]
    .filter(([name]) => KEPT_REFS.some((prefix) =>
      name.startsWith(`${ kept }/${ prefix.slice(REFS.length) }`)))
    .map(([name, value]) => [`${ REFS }${ name.slice(kept.length + 1) }`, value]));
  const named = Object.entries(point.refs);
  const parent = git.read(['rev-parse', '--quiet', '--verify', `${ point.index }^`]);
  const head = parent.status === 0 ? parent.stdout.trim() : undefined;

  if (
    refs.get(`${ kept }/index`) !== point.index
    || refs.get(`${ kept }/working-tree`) !== point.workingTree
  ) {
    return `its index or working tree differs from ${ kept }`;
  }

  if (named.length !== copies.size || named.some(([name, value]) => copies.get(name) !== value)) {
    return `its branches and tags differ from those under ${ kept }`;
  }

  return head === point.head ? undefined : `its head differs from the parent of ${ kept }/index`;
}

function isRefs(value: unknown): value is Readonly<Record<string, string>> {
  return isRecord(value) && Object.values(value).every((ref) => typeof ref === 'string');
}
