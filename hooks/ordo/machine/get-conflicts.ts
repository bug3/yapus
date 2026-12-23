import { existsSync } from 'node:fs';
import { getHooksPath } from '../../shared/hooks-path/get-hooks-path.ts';
import { getStampPath } from '../../shared/hooks-path/get-stamp-path.ts';
import { hasInjectedHooksPath } from '../../shared/hooks-path/has-injected-hooks-path.ts';

// What stops an install or an upgrade into home, one sentence each; empty when
// nothing does. An upgrade needs the stamp and ignores the rules directories;
// an install refuses each of them that stands: the active profile's and the
// default home's, which it refused before the folder followed the profile.
// globalHooksPath is the global core.hooksPath as git reads it, if set.
export function getConflicts(
  mode: 'machine' | 'upgrade',
  { home, rulesDirectories, env, globalHooksPath }: {
    readonly home: string;
    readonly rulesDirectories: readonly string[];
    readonly env: NodeJS.ProcessEnv;
    readonly globalHooksPath: string | undefined;
  },
): string[] {
  const stamp = getStampPath(home);
  const isUpgrade = mode === 'upgrade';
  const standing = isUpgrade
    ? []
    : [...new Set(rulesDirectories)].filter((path) => existsSync(path));
  const isForeign = globalHooksPath !== undefined && globalHooksPath !== getHooksPath(home);

  return [
    ...isUpgrade && !existsSync(stamp)
      ? [`${ stamp } is absent; the person can run /ordo:machine or ask for it`]
      : [],
    ...!isUpgrade && existsSync(stamp)
      ? [`${ stamp } exists; the person can run /ordo:upgrade or ask for it`]
      : [],
    ...standing.map((path) => `${ path } exists; remove it first`),
    ...isForeign
      ? [`the global core.hooksPath is ${ globalHooksPath }; unset it first, in the file that `
        + 'git config --global --includes --show-origin --get core.hooksPath names']
      : [],
    ...hasInjectedHooksPath(env)
      ? ['GIT_CONFIG_* sets core.hooksPath (the old agent layer); retire it first']
      : [],
  ];
}
