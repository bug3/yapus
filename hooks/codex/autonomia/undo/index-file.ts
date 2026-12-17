import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync, linkSync, lstatSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { PRIVATE_INDEX } from '../../../shared/afk/restore/get-tree-stamp.ts';
import { indexMessage } from '../../../shared/afk/restore/record-restore-point.ts';
import { hashText } from '../../../shared/files/hash-text.ts';
import type { Fields } from '../../../shared/files/read-record.ts';
import type { Location } from './location.ts';

const PRIVATE_MODE = 0o600;
const PERMISSIONS = 0o777;
const SPECIAL_BITS = 0o7000;

interface Part {
  readonly bytes: Buffer;
  readonly mode: number;
  readonly mtime: Date;
}

interface Shared extends Part {
  readonly name: string;
}

export interface Index {
  readonly main: Part | undefined;
  readonly shared: Shared | undefined;
}

function readPart(path: string): Part | undefined {
  const stat = lstatSync(path, { throwIfNoEntry: false });

  if (stat === undefined) {
    return undefined;
  }

  if (!stat.isFile()) {
    throw new Error('Expected a regular Git index file');
  }

  if ((stat.mode & SPECIAL_BITS) !== 0) {
    throw new Error('Unsupported Git index mode. Check its special permission bits');
  }

  return { bytes: readFileSync(path), mode: stat.mode & PERMISSIONS, mtime: stat.mtime };
}

function sharedName(where: Location, pathToIndex: string): string | undefined {
  // A disabled splitIndex hides the on-disk link. A read-only probe with it
  // enabled returns an all-zero base for an index that has no link yet.
  const path = where.git.run([
    '-c', 'core.splitIndex=true', '-c', 'index.sparse=false', '-c', 'core.sparseCheckout=false',
    'rev-parse', '--shared-index-path',
  ], { indexFile: pathToIndex });
  const name = basename(path);

  return name === '' || /^sharedindex\.0+$/.test(name) ? undefined : name;
}

function sharedPath(where: Location, name: string): string {
  if (!/^sharedindex\.(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(name)) {
    throw new Error('Invalid shared Git index name');
  }

  return join(dirname(where.index), name);
}

function readShared(where: Location, name: string | undefined): Shared | undefined {
  if (name === undefined) {
    return undefined;
  }

  const base = readPart(sharedPath(where, name));

  if (base === undefined) {
    throw new Error('Missing shared Git index file');
  }

  return { ...base, name };
}

function digest(part: Part): string {
  return createHash('sha256').update(part.bytes).digest('hex');
}

function receipt({ main, shared }: Index) {
  return {
    index: main === undefined ? 'absent' : digest(main),
    indexMode: main?.mode,
    indexMtime: main?.mtime.getTime(),
    sharedName: shared?.name,
    sharedMode: shared?.mode,
    sharedMtime: shared?.mtime.getTime(),
    sharedHash: shared === undefined ? undefined : digest(shared),
  };
}

export function indexDigest(index: Fields, inventory: Fields): string {
  return hashText(JSON.stringify([index, inventory.modes, inventory.files]));
}

function writePrivate(path: string, part: Part): void {
  writeFileSync(path, part.bytes, { flag: 'wx', mode: PRIVATE_MODE });
  // A newer index timestamp can hide same-size edits from Git's racy-clean check.
  utimesSync(path, part.mtime, part.mtime);
}

export function saveIndex(where: Location, folder: string): Fields {
  const main = readPart(where.index);
  const shared = readShared(where, sharedName(where, where.index));

  if (main !== undefined) {
    writePrivate(join(folder, 'index'), main);
  }

  if (shared !== undefined) {
    writePrivate(join(folder, 'shared-index'), shared);
  }

  return receipt({ main, shared });
}

function readBackup(path: string, mode: unknown, modified: unknown): Part | undefined {
  const part = readPart(path);

  if (part === undefined && mode === undefined && modified === undefined) {
    return undefined;
  }

  if (part === undefined || typeof mode !== 'number' || !Number.isInteger(mode)
    || mode < 0 || mode > PERMISSIONS) {
    throw new Error('Invalid Git index backup or mode');
  }

  if ((part.mode & 0o077) !== 0) {
    throw new Error('Expected a private Git index backup');
  }

  if (modified === undefined) {
    return { ...part, mode };
  }

  if (typeof modified !== 'number' || new Date(modified).getTime() !== modified) {
    throw new Error('Invalid saved Git index timestamp');
  }

  return { ...part, mode, mtime: new Date(modified) };
}

function checkBase(where: Location, shared: Shared): boolean {
  const current = readPart(sharedPath(where, shared.name));

  if (current === undefined) {
    return false;
  }

  if (!current.bytes.equals(shared.bytes) || current.mode !== shared.mode) {
    throw new Error('The existing shared Git index differs from the backup');
  }

  return true;
}

function verifyChecksum(bytes: Buffer, commit: string): void {
  const length = commit.length / 2;
  const trailer = bytes.subarray(-length);

  // index.skipHash stores a zero trailer. Git still has to agree on every staged entry.
  if (!trailer.every((byte) => byte === 0)) {
    const hash = createHash(length === 20 ? 'sha1' : 'sha256');

    if (!hash.update(bytes.subarray(0, -length)).digest().equals(trailer)) {
      throw new Error('Invalid Git index checksum');
    }
  }
}

// Compare from an empty tree so Git cannot skip entries using the cached TREE extension,
// including a stale cache already present at capture time.
function verifyEntries(where: Location, pathToIndex: string, commit: string): void {
  const { git } = where;
  const empty = git.run(['hash-object', '-t', 'tree', '--stdin'], { input: '' });
  const diff = ['--no-replace-objects', '-c', 'core.quotePath=true', 'diff', '--raw',
    '--no-abbrev', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames',
    '--ignore-submodules=none'];
  const staged = git.read([...diff, '--cached', '--ita-invisible-in-index', empty, '--'],
    { indexFile: pathToIndex });
  const recorded = git.read([...diff, empty, commit, '--']);

  if (staged.status !== 0 || recorded.status !== 0 || staged.stdout !== recorded.stdout) {
    throw new Error('The saved Git index has different staged entries');
  }
}

function verifyTree(where: Location, { main, shared }: Index, commit: string): void {
  const { git } = where;
  const scratch = mkdtempSync(join(where.directory, 'verify-'));
  const pathToIndex = join(scratch, 'index');

  try {
    if (shared !== undefined) {
      verifyChecksum(shared.bytes, commit);
      checkBase(where, shared);
      writePrivate(join(scratch, shared.name), shared);
    }

    if (main !== undefined) {
      verifyChecksum(main.bytes, commit);
      writePrivate(pathToIndex, main);
    }

    verifyEntries(where, pathToIndex, commit);

    // Git may refresh the TREE extension, so write-tree only sees a scratch copy.
    const expected = git.run(['--no-replace-objects', 'rev-parse', `${ commit }^{tree}`]);

    if (sharedName(where, pathToIndex) !== shared?.name
      || git.run([...PRIVATE_INDEX, 'write-tree'], { indexFile: pathToIndex }) !== expected) {
      throw new Error('The saved Git index does not match its restore point');
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

interface SavedIndex {
  readonly folder: string;
  readonly manifest: Fields;
  readonly commit: string;
}

export function indexFile(where: Location, { folder, manifest, commit }: SavedIndex): Index {
  // Inspect the stored message independently of log encoding and display options.
  const raw = where.git.run(['--no-replace-objects', 'cat-file', 'commit', commit]);
  const message = raw.split('\n\n').slice(1).join('\n\n');
  const isLegacy = message === indexMessage();
  const path = join(folder, 'index');
  const mode = isLegacy && manifest.index !== 'absent' ? PRIVATE_MODE : manifest.indexMode;
  const main = readBackup(path, mode, manifest.indexMtime);
  const base = readBackup(join(folder, 'shared-index'), manifest.sharedMode, manifest.sharedMtime);
  const { sharedName: name } = manifest;

  if ((base === undefined) !== (name === undefined) || (isLegacy && base !== undefined)) {
    throw new Error('Invalid shared Git index backup');
  }

  const shared = base === undefined || typeof name !== 'string' ? undefined : { ...base, name };
  const saved = receipt({ main, shared });

  // The retained commit binds the original bytes and modes even if a damaged
  // backup and its local manifest agree. Older checkpoints only stored the digest.
  if (manifest.index !== saved.index || manifest.sharedHash !== saved.sharedHash
    || saved.sharedName !== name || saved.sharedMtime !== manifest.sharedMtime
    || (isLegacy && (manifest.indexMode !== undefined || manifest.indexMtime !== undefined))
    || (!isLegacy && saved.indexMtime !== manifest.indexMtime)
    || (!isLegacy && message !== indexMessage(indexDigest(saved, manifest)))) {
    throw new Error('The saved Git index changed');
  }

  const index = { main, shared: isLegacy ? readShared(where, sharedName(where, path)) : shared };

  verifyTree(where, index, commit);

  return index;
}

function putIndex(path: string, part: Part, action: 'replace' | 'create'): void {
  const temp = `${ path }.${ randomUUID() }`;

  try {
    writePrivate(temp, part);
    chmodSync(temp, part.mode);

    if (action === 'create') {
      linkSync(temp, path);
    } else {
      renameSync(temp, path);
    }
  } finally {
    rmSync(temp, { force: true });
  }
}

export function restoreIndex(where: Location, { main, shared }: Index): void {
  if (shared !== undefined && !checkBase(where, shared)) {
    putIndex(sharedPath(where, shared.name), shared, 'create');
  }

  if (main === undefined) {
    // read-tree creates an index even when the saved tree was empty.
    rmSync(where.index, { force: true });
  } else {
    putIndex(where.index, main, 'replace');
  }
}
