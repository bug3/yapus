import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { getHooksPath } from '../../shared/hooks-path/get-hooks-path.ts';
import { getStampPath } from '../../shared/hooks-path/get-stamp-path.ts';
import { hasInjectedHooksPath } from '../../shared/hooks-path/has-injected-hooks-path.ts';
import {
  FIND_HOOKS_PATH, readGlobalHooksPath,
} from '../../shared/hooks-path/read-global-hooks-path.ts';
import { readPluginVersion } from '../../shared/read-plugin-version.ts';
import { writeGlobalHooksPath } from '../machine/hooks-path/write-global-hooks-path.ts';
import { copyHooks } from '../machine/write-hooks.ts';

export function installMachine(
  root: string,
  mode: 'machine' | 'upgrade',
  env: NodeJS.ProcessEnv,
): string[] {
  const home = env.HOME ?? '';
  const version = readPluginVersion(root);
  const stamp = getStampPath(home);
  const isShared = existsSync(stamp);
  const target = getHooksPath(home);
  const configured = readGlobalHooksPath();

  if (hasInjectedHooksPath(env)) {
    throw new Error('Foreign core.hooksPath. Check the existing Git setup first');
  }

  if (configured !== undefined && configured !== target) {
    throw new Error(`The global core.hooksPath is ${ configured }; ${ FIND_HOOKS_PATH }`);
  }

  if (mode === 'upgrade' && !isShared) {
    throw new Error('No Ordo machine installation. Install first');
  }

  if (!isShared && existsSync(dirname(target))) {
    throw new Error(`Unstamped hook directory ${ dirname(target) }. `
      + `An installation stopped before writing ${ stamp }. `
      + 'Remove the directory, then install again');
  }

  const stamped = isShared ? readFileSync(stamp, 'utf8').trim() : undefined;

  if (stamped !== undefined && isNewer(stamped, version)) {
    throw new Error(`Ordo ${ stamped } hooks at ${ target } are newer than this package's `
      + `${ version }. Update the package first`);
  }

  if (stamped !== undefined && mode === 'machine' && stamped !== version) {
    throw new Error('An earlier Ordo installation exists. Run upgrade');
  }

  copyHooks(join(root, 'hooks'), dirname(target));

  if (configured === undefined) {
    writeGlobalHooksPath(target);
  }

  writeFileSync(stamp, version, { mode: 0o600 });

  return [`Installed Ordo ${ version } at ${ target }`,
    'To undo, unset the global core.hooksPath only while it points here.',
    'Keep this directory while the other client uses it.'];
}

// Whether the version a stamp holds is later than own, part by part as numbers.
function isNewer(stamped: string, own: string): boolean {
  const parts = stamped.split('.').map((part) => Number(part));
  const ownParts = own.split('.').map((part) => Number(part));
  const first = parts.findIndex((part, index) => part !== ownParts[index]);

  return first !== -1 && (parts[first] ?? 0) > (ownParts[first] ?? 0);
}
