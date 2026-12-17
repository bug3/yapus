import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { getMainRoot } from '../shared/exclusion/get-main-root.ts';
import { readRecord } from '../shared/files/read-record.ts';
import { isSafeId } from '../shared/is-safe-id.ts';

// Whether git runs for a live Codex thread whose start folder shares the main
// root of cwd: `agent` when it does, `other` otherwise.
export type CodexAgentCheck =
  | { readonly kind: 'agent' }
  | { readonly kind: 'other' };

const OTHER: CodexAgentCheck = { kind: 'other' };

export function isCodexAgent(cwd: string, env: NodeJS.ProcessEnv): CodexAgentCheck {
  const { HOME: home, CODEX_THREAD_ID: thread } = env;

  if (home === undefined || !isSafeId(thread) || env.CLAUDECODE === '1') {
    return OTHER;
  }

  const stamp = join(home, '.yapus/runtime/codex', thread, 'ordo/active.json');

  if (!existsSync(stamp)) {
    return OTHER;
  }

  const active = readRecord(stamp);

  if (active.format !== 1 || typeof active.turn !== 'string' || typeof active.epoch !== 'string'
    || typeof active.initial !== 'string') {
    return OTHER;
  }

  return getMainRoot(active.initial, env) === getMainRoot(cwd, env) ? { kind: 'agent' } : OTHER;
}
