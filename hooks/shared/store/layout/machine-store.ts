import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { field, readRecord } from '../../files/read-record.ts';
import { isSafeId } from '../../is-safe-id.ts';

// The durable project store is independent of which decision archive is active.
export function machineStore(home: string): string {
  if (!isAbsolute(home)) {
    throw new Error('Project history requires an absolute home');
  }

  return join(home, '.yapus');
}

export function machineRoot(home: string, config?: string): string {
  const fallback = join(config ?? home, '.yapus');
  const file = join(home, '.yapus', 'active.json');

  if (!isAbsolute(home) || !existsSync(file)) {
    return fallback;
  }

  const pointer = readRecord(file);
  const id = field(pointer, 'id');

  if (pointer.format !== 1 || !isSafeId(id)) {
    throw new Error('Unknown shared state format. Check migration status');
  }

  if (config !== undefined
    && pointer.config !== (existsSync(config) ? realpathSync(config) : config)) {
    return fallback;
  }

  const root = join(home, '.yapus', 'profiles', id, '.yapus');

  if (!existsSync(root) || realpathSync(root) !== root) {
    throw new Error('Missing active Yapus store. Restore its verified backup');
  }

  return root;
}

export function settingsRoot(home: string): string {
  const pointer = join(home, '.yapus', 'active.json');
  const origin = existsSync(pointer) ? field(readRecord(pointer), 'origin') : 'yapus';

  if (!/^[A-Za-z0-9_][\w-]*$/.test(origin)) {
    throw new Error('Invalid installation origin');
  }

  return join(machineRoot(home), 'state', origin);
}

export function runtimePath(home: string, session: string): string {
  if (!isAbsolute(home) || !isSafeId(session)) {
    throw new Error('Invalid home or session id');
  }

  return join(home, '.yapus', 'runtime', 'codex', session);
}
