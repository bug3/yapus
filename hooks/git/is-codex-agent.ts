import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { getMainRoot } from '../shared/exclusion/get-main-root.ts';
import { readRecord } from '../shared/files/read-record.ts';
import { isSafeId } from '../shared/is-safe-id.ts';

export function isCodexAgent(cwd: string, env: NodeJS.ProcessEnv): boolean {
  const { HOME: home, CODEX_THREAD_ID: thread } = env;

  if (home === undefined || !isSafeId(thread) || env.CLAUDECODE === '1') {
    return false;
  }

  const stamp = join(home, '.yapus/runtime/codex', thread, 'ordo/active.json');

  if (!existsSync(stamp)) {
    return false;
  }

  const active = readRecord(stamp);

  return active.format === 1 && typeof active.turn === 'string' && typeof active.epoch === 'string'
    && typeof active.initial === 'string'
    && getMainRoot(active.initial, env) === getMainRoot(cwd, env);
}
