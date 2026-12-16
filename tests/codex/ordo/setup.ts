import { execFileSync, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { buildMarket } from '../../../hooks/codex/package/build-market.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { handleEvent } from '../../../hooks/codex/session/run-hook.ts';
import { readHook } from '../../../hooks/codex/session/read-hook.ts';
import { makeLab, type Lab } from '../fixtures/make-lab.ts';

interface Setup extends Omit<Lab, 'cli'> {
  readonly cli: (...args: string[]) => SpawnSyncReturns<string>;
  readonly claude: (mode?: string) => SpawnSyncReturns<string>;
  readonly agent: (env: NodeJS.ProcessEnv, ...args: string[]) => SpawnSyncReturns<string>;
  readonly git: (...args: string[]) => string;
  readonly activate: () => NodeJS.ProcessEnv;
  readonly home: string;
  readonly plugin: string;
}

export function setup(t: TestContext): Setup {
  const lab = makeLab(t);
  const market = join(lab.root, 'market');

  buildMarket(market);

  const plugin = join(market, 'plugins/ordo');
  const options = { env: lab.env, cwd: lab.cwd, timeout: 15000, encoding: 'utf8' } as const;
  const home = join(lab.root, 'home');
  const cli = (...args: string[]) => spawnSync(process.execPath, [
    join(plugin, 'hooks/ordo/portable/main.ts'), ...args,
  ], options);
  const claude = (mode = 'machine') => spawnSync(process.execPath, [
    join(SOURCE, 'hooks/ordo/machine/main.ts'), join(SOURCE, 'plugins/ordo'), mode,
  ], options);
  const git = (...args: string[]) => execFileSync('git', args, options).trimEnd();
  const agent = (env: NodeJS.ProcessEnv, ...args: string[]) => spawnSync('git', args, {
    ...options, env: { ...lab.env, ...env },
  });
  const activate = () => {
    const env = { ...lab.env, PLUGIN_ROOT: plugin };
    const input = { session_id: 'test-agent', turn_id: 'turn', cwd: lab.cwd };

    handleEvent(readHook({ ...input, hook_event_name: 'SessionStart' }, env));
    handleEvent(readHook({ ...input, hook_event_name: 'UserPromptSubmit' }, env));

    return { CODEX_THREAD_ID: input.session_id };
  };

  return { ...lab, cli, claude, git, home, agent, activate, plugin };
}
