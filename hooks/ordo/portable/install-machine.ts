import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { getHooksPath, portableDirectory } from '../../shared/hooks-path/get-hooks-path.ts';
import { getStampPath } from '../../shared/hooks-path/get-stamp-path.ts';
import { hasInjectedHooksPath } from '../../shared/hooks-path/has-injected-hooks-path.ts';
import { readGlobalHooksPath } from '../../shared/hooks-path/read-global-hooks-path.ts';
import { readPluginVersion } from '../../shared/read-plugin-version.ts';
import { writeGlobalHooksPath } from '../machine/hooks-path/write-global-hooks-path.ts';
import { copyHooks } from '../machine/write-hooks.ts';

export function installMachine(
  root: string,
  mode: 'machine' | 'upgrade',
  env: NodeJS.ProcessEnv,
): string[] {
  const home = env.HOME ?? '';
  const portable = portableDirectory(home);
  const version = readPluginVersion(root);
  const legacy = getStampPath(home);
  const stamp = join(portable, 'version');
  const isShared = existsSync(stamp);
  const isLegacy = existsSync(legacy);
  const target = isLegacy || isShared ? getHooksPath(home) : join(portable, 'hooks/git');
  const configured = readGlobalHooksPath();

  if (hasInjectedHooksPath(env) || (configured !== undefined && configured !== target)) {
    throw new Error('Foreign core.hooksPath. Check the existing Git setup first');
  }

  if (mode === 'upgrade' && !isLegacy && !isShared) {
    throw new Error('No Ordo machine installation. Install first');
  }

  if (isLegacy && readFileSync(legacy, 'utf8').trim() !== version) {
    throw new Error('Upgrade the original Claude Ordo installation first');
  }

  if (isLegacy && !isShared) {
    if (!existsSync(join(target, 'is-codex-agent.ts')) || configured !== target) {
      throw new Error('Check the original Claude Ordo hook chain before sharing');
    }

    return [`Sharing the existing Git hooks at ${ target }`];
  }

  if (!isShared && existsSync(dirname(target))) {
    throw new Error(`Unstamped hook directory ${ dirname(target) }. `
      + `An installation stopped before writing ${ stamp }. `
      + 'Remove the directory, then install again');
  }

  const claudeHooks = join(dirname(legacy), 'hooks');

  if (!isLegacy && existsSync(claudeHooks)) {
    throw new Error(`Unstamped hook directory ${ claudeHooks }. `
      + `A Claude Code installation stopped before writing ${ legacy }. `
      + 'Finish it there or remove the directory, then install again');
  }

  if (isShared && mode === 'machine' && readFileSync(stamp, 'utf8').trim() !== version) {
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
