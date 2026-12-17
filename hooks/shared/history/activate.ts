import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { readRecord } from '../files/read-record.ts';
import { withLock } from '../files/with-lock.ts';
import { writeRecord } from '../files/write-record.ts';
import { checkWriters } from './check-writers.ts';
import { inventory, type Inventory, PARTS } from './inventory.ts';
import { machineRoot } from './machine-root.ts';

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
}

interface Activation {
  readonly root: string;
  readonly backup: string;
  readonly id: string;
}

const UNCHECKED = 'Check absolute home, configuration directory and installation origin';
const UNVERIFIED = 'Wrong activation, missing backup or changed legacy store';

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

  return {
    digest, files: files.size, decisions: legacy.decisions,
    before: legacy.digest, local: current.digest,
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

// Prepare and verify all replacements beside the old store. The pointer is
// removed last, so a failed copy never makes a partial tree authoritative.
export function rollback(source: Source, id: string): void {
  const { home, config, origin } = source;
  const base = join(home, '.yapus');

  // The pointer names an activation by real paths, as the preview requires,
  // and a session finds the store through them.
  if (realpathSync(home) !== home || realpathSync(config) !== config) {
    throw new Error(UNCHECKED);
  }

  withLock(base, () => {
    const pointer = join(base, 'active.json');

    checkWriters(config, base);
    const active = readRecord(pointer);
    const root = machineRoot(home);
    const original = join(config, '.yapus');

    if (active.id !== id || active.config !== config || active.origin !== origin
      || inventory(original).digest !== active.before || inventory(base).digest !== active.local
      || inventory(join(base, 'backups', id, 'original')).digest !== active.before) {
      throw new Error(UNVERIFIED);
    }

    const current = inventory(root);
    const restore = join(config, `.yapus-restore-${ randomUUID() }`);
    const saved = join(config, `.yapus-before-${ id }`);

    copy(root, restore, current);

    if (inventory(restore).digest !== current.digest
      || inventory(root).digest !== current.digest) {
      throw new Error('Restore verification failed. The shared store is still active');
    }

    mkdirSync(saved, { mode: 0o700 });
    mkdirSync(original, { recursive: true, mode: 0o700 });

    try {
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
      for (const part of PARTS.toReversed()) {
        const prior = join(saved, part);
        const replacement = join(original, part);
        const ready = join(restore, part);

        if (existsSync(prior)) {
          if (existsSync(replacement)) {
            renameSync(replacement, ready);
          }

          renameSync(prior, replacement);
        }
      }

      throw error;
    }
  });
}
