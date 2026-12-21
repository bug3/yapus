import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import {
  getEnvWithoutCompileCache,
} from '../../../helpers/compile-cache/get-env-without-compile-cache.ts';
import { copyPlugin as copyPluginTo } from '../../../helpers/plugin/copy-plugin.ts';
import { getGitEnv } from '../../../helpers/run-git.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';

export const PLUGIN = join(import.meta.dirname, '..', '..', '..', '..', 'plugins', 'ordo');

const SUBPROCESS_TIMEOUT_MS = 20000;

// A copy of the plugin in the test's temporary directory. Returns the copy's root.
export function copyPlugin(t: TestContext): string {
  const root = join(makeTempDir(t), 'plugin');

  copyPluginTo(root);

  return root;
}

// The program ordo/repo run through the plugin copy's run.sh on repo,
// with the language argument when one is given, and no NODE_COMPILE_CACHE.
export function runProject(
  root: string,
  repo: string,
  language?: string,
): SpawnSyncReturns<string> {
  return spawnSync(
    'bash',
    [
      join(root, 'runtime', 'run.sh'),
      'ordo/repo',
      root,
      repo,
      ...language === undefined ? [] : [language],
    ],
    {
      encoding: 'utf8',
      env: getGitEnv(getEnvWithoutCompileCache(process.env)),
      timeout: SUBPROCESS_TIMEOUT_MS,
    },
  );
}
