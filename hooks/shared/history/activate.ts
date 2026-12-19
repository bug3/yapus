import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { readRecord } from '../files/read-record.ts';
import { withLock } from '../files/with-lock.ts';
import { writeRecord } from '../files/write-record.ts';
import { machineRoot } from '../store/layout/machine-store.ts';
import { checkWriters } from './check-writers.ts';
import { inventory, type Inventory, PARTS } from './inventory.ts';

export interface Source {
  readonly home: string;
  readonly config: string;
  readonly origin: string;
}

interface Plan {
  readonly digest: string;
  readonly decisions: number;
  readonly files: number;
  readonly before: string;
  readonly local: string;
  // The settings files of the store under home that Codex stops reading once
  // the activation makes it read the origin's settings instead.
  readonly inactive: readonly string[];
}

interface Activation {
  readonly root: string;
  readonly backup: string;
  readonly id: string;
}

interface Restored {
  // The files written while the shared store was active: the restored store
  // holds them, and the store under home keeps what it held at the activation.
  readonly stale: readonly string[];
}

// Where a rollback works: the legacy store it replaces, the verified backup of
// that store, the directory it moves the store's parts out to and the copy it
// moves in from.
interface Staging {
  readonly original: string;
  readonly backup: string;
  readonly saved: string;
  readonly restore: string;
}

// In the copy a rollback moves in from: the hash of each file it places, which
// a repeat needs, since the shared store may be written to after the copy.
const PLACED = 'placed.json';
const UNCHECKED = 'Check absolute home, configuration directory and installation origin';
const UNVERIFIED = 'Wrong activation, missing backup or changed legacy store';
// Where Codex keeps its settings until an activation names another origin.
const CODEX_ORIGIN = 'yapus';

function inspect(source: Source) {
  const { home, config, origin } = source;
  const old = join(config, '.yapus');
  const local = join(home, '.yapus');

  if (realpathSync(home) !== home || realpathSync(config) !== config || home === config
    || !/^[A-Za-z0-9_][\w-]*$/.test(origin)) {
    throw new Error(UNCHECKED);
  }

  if (existsSync(join(local, 'active.json'))) {
    throw new Error('Already using a shared store. Verify its history before migrating');
  }

  checkWriters(config, local);
  const legacy = inventory(old);
  const current = inventory(local);

  for (const [name, hash] of current.files) {
    if (legacy.files.has(name) && legacy.files.get(name) !== hash) {
      throw new Error(`Archive conflict at ${ name }. Resolve the origins before importing`);
    }
  }

  return { old, local, legacy, current };
}

export function preview(source: Source): Plan {
  const { legacy, current } = inspect(source);
  const files = new Set([...legacy.files.keys(), ...current.files.keys()]);
  const digest = createHash('sha256')
    .update(JSON.stringify([source.home, source.config, source.origin, legacy.digest,
      current.digest])).digest('hex');
  const settings = join('state', CODEX_ORIGIN, sep);

  return {
    digest, files: files.size, decisions: legacy.decisions,
    before: legacy.digest, local: current.digest,
    inactive: source.origin === CODEX_ORIGIN
      ? []
      : [...current.files.keys()].filter((name) => name.startsWith(settings)),
  };
}

function copy(source: string, target: string, manifest: Inventory): void {
  mkdirSync(target, { recursive: true, mode: 0o700 });

  for (const [path, hash] of manifest.files) {
    const out = join(target, path);

    if (!existsSync(out)) {
      mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
      writeFileSync(out, readFileSync(join(source, path)), { mode: 0o600, flag: 'wx' });
    }

    if (createHash('sha256').update(readFileSync(out)).digest('hex') !== hash) {
      throw new Error(`Copy verification failed for ${ path }`);
    }
  }
}

export function activate(source: Source, acceptedDigest: string): Activation {
  const { home, config, origin } = source;
  const base = join(home, '.yapus');

  if (preview(source).digest !== acceptedDigest) {
    throw new Error('Changed or unconfirmed migration preview');
  }

  return withLock(base, () => {
    const { old, local, legacy, current } = inspect(source);
    const plan = preview(source);
    const id = randomUUID();
    const root = join(local, 'profiles', id, '.yapus');
    const backup = join(local, 'backups', id, 'original');

    copy(old, backup, legacy);
    copy(local, join(local, 'backups', id, 'local'), current);
    copy(backup, root, legacy);
    copy(local, root, current);

    const merged = inventory(root);

    if (plan.digest !== acceptedDigest || preview(source).digest !== acceptedDigest
      || inventory(backup).digest !== plan.before || merged.files.size !== plan.files) {
      throw new Error('Migration changed while copying. Repeat the preview');
    }

    writeRecord(join(base, 'active.json'), {
      format: 1, id, config, origin, before: plan.before, local: plan.local,
    });

    return { root, backup, id };
  });
}

// Put the legacy store back as it was before a rollback's moves, from what is
// on disk alone, so that a caught failure and a repeat after an interruption
// take the same steps. The saved directory holds each part that was moved out,
// and a part the verified backup lacks held no file, so the rollback placed
// what lies there. A placed part is removed only while each of its files is
// the one the rollback recorded, so that nothing written to it since is lost.
function reverse({ original, backup, saved, restore }: Staging): void {
  if (existsSync(saved)) {
    const recorded = readRecord(join(restore, PLACED));
    const placed = PARTS.filter((part) =>
      existsSync(join(saved, part)) || !existsSync(join(backup, part)));

    if ([...inventory(original).files].some(([name, hash]) =>
      placed.some((part) => part === name.split(sep)[0]) && recorded[name] !== hash)) {
      throw new Error(UNVERIFIED);
    }

    for (const part of placed.toReversed()) {
      const prior = join(saved, part);

      rmSync(join(original, part), { recursive: true, force: true });

      if (existsSync(prior)) {
        renameSync(prior, join(original, part));
      }
    }

    rmdirSync(saved);
  }

  rmSync(restore, { recursive: true, force: true });
}

// Prepare and verify all replacements beside the old store. The pointer is
// removed last, so a failed copy never makes a partial tree authoritative. A
// failure puts the legacy store back, and a repeat first does so for a run
// that was interrupted. Returns what the store under home lacks afterwards.
export function rollback(source: Source, id: string): Restored {
  const { home, config, origin } = source;
  const base = join(home, '.yapus');

  // The pointer names an activation by real paths, as the preview requires,
  // and a session finds the store through them.
  if (realpathSync(home) !== home || realpathSync(config) !== config) {
    throw new Error(UNCHECKED);
  }

  return withLock(base, () => {
    const pointer = join(base, 'active.json');

    checkWriters(config, base);
    const active = readRecord(pointer);
    const root = machineRoot(home);
    const original = join(config, '.yapus');
    const backup = join(base, 'backups', id, 'original');
    const saved = join(config, `.yapus-before-${ id }`);
    // Named by the activation, so a repeat finds the copy of an interrupted run.
    const restore = join(config, `.yapus-restore-${ id }`);
    const staging = { original, backup, saved, restore };
    const legacy = inventory(backup);

    if (active.id !== id || active.config !== config || active.origin !== origin
      || legacy.digest !== active.before) {
      throw new Error(UNVERIFIED);
    }

    reverse(staging);
    const local = inventory(base);

    if (inventory(original).digest !== active.before || local.digest !== active.local) {
      throw new Error(UNVERIFIED);
    }

    const current = inventory(root);

    try {
      copy(root, restore, current);

      if (inventory(restore).digest !== current.digest
        || inventory(root).digest !== current.digest) {
        throw new Error('Restore verification failed. The shared store is still active');
      }

      writeRecord(join(restore, PLACED), Object.fromEntries(current.files));
      mkdirSync(saved, { mode: 0o700 });
      mkdirSync(original, { recursive: true, mode: 0o700 });

      for (const part of PARTS) {
        const destination = join(original, part);
        const ready = join(restore, part);

        if (existsSync(destination)) {
          renameSync(destination, join(saved, part));
        }

        if (existsSync(ready)) {
          renameSync(ready, destination);
        }
      }

      if (inventory(original).digest !== current.digest) {
        throw new Error('Restore changed after verification');
      }

      rmSync(pointer);
    } catch (error) {
      reverse(staging);

      throw error;
    }

    rmSync(restore, { recursive: true, force: true });

    // The activation merged both stores, so a file that differs from both
    // copies of that time was written since.
    return {
      stale: [...current.files].filter(([name, hash]) =>
        (local.files.get(name) ?? legacy.files.get(name)) !== hash).map(([name]) => name),
    };
  });
}
