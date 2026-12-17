import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isSafeId } from '../../shared/is-safe-id.ts';
import { type Fields, field, readRecord } from '../../shared/files/read-record.ts';

export interface Hook {
  readonly env: NodeJS.ProcessEnv;
  readonly input: Fields;
  readonly plugin: string;
  readonly version: string;
  readonly dependencies: readonly string[];
  readonly root: string;
  readonly home: string;
  readonly session: string;
  readonly event: string;
  readonly initial: string;
  readonly runtime: string;
}

export function runtimePath(home: string, session: string): string {
  if (!isAbsolute(home) || !isSafeId(session)) {
    throw new Error('Invalid home or session id');
  }

  return join(home, '.yapus', 'runtime', 'codex', session);
}

export function readHook(input: Fields, env: NodeJS.ProcessEnv): Hook {
  const home = env.HOME ?? '';
  const root = env.PLUGIN_ROOT ?? '';

  if (!isAbsolute(root)) {
    throw new Error('Missing plugin root');
  }

  const manifest = readRecord(join(root, 'yapus.json'));
  const plugin = field(manifest, 'name');
  const { dependencies } = manifest;
  const version = field(manifest, 'version');
  const session = field(input, 'session_id');
  const runtime = runtimePath(home, session);
  const event = field(input, 'hook_event_name');

  if (manifest.format !== 1 || !isSafeId(plugin) || !Array.isArray(dependencies)
    || !dependencies.every(isSafeId)) {
    throw new Error('Incompatible Yapus installation. Update all selected plugins');
  }

  const stamp = join(runtime, plugin, 'active.json');
  const prior = existsSync(stamp) ? readRecord(stamp) : undefined;
  const cwd = field(input, 'cwd');

  if (!isAbsolute(cwd) || (prior !== undefined && prior.format !== 1)) {
    throw new Error('Invalid project directory or incompatible session format');
  }

  const initial = prior === undefined ? realpathSync(cwd) : field(prior, 'initial');

  return {
    env, input, plugin, version, dependencies, root, home, session, event, initial, runtime,
  };
}
