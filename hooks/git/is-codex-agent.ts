import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { getMainRoot } from '../shared/exclusion/get-main-root.ts';
import { readRecord } from '../shared/files/read-record.ts';
import { isSafeId } from '../shared/is-safe-id.ts';
import { codexRuntime } from '../shared/store/layout/machine-store.ts';

// Whether git runs for a live Codex thread whose start folder shares the main
// root of cwd: `agent` when it does, `other` otherwise, and `refused` with the
// reason and the next step when the start folder is gone. Throws on a defect,
// such as an unreadable stamp.
export type CodexAgentCheck =
  | { readonly kind: 'agent' }
  | { readonly kind: 'other' }
  | { readonly kind: 'refused'; readonly reason: string; readonly nextStep: string };

const OTHER: CodexAgentCheck = { kind: 'other' };

export function isCodexAgent(cwd: string, env: NodeJS.ProcessEnv): CodexAgentCheck {
  const { HOME: home, CODEX_THREAD_ID: thread } = env;

  if (home === undefined || !isAbsolute(home) || !isSafeId(thread) || env.CLAUDECODE === '1') {
    return OTHER;
  }

  const stamp = join(codexRuntime(env, thread), 'ordo/active.json');

  if (!existsSync(stamp)) {
    return OTHER;
  }

  const active = readRecord(stamp);

  if (active.format !== 1 || typeof active.turn !== 'string' || typeof active.epoch !== 'string'
    || typeof active.initial !== 'string') {
    return OTHER;
  }

  // A gone folder has no repository to compare, and `other` would switch the
  // branch check off.
  if (!existsSync(active.initial)) {
    return {
      kind: 'refused',
      reason: `the start folder ${ active.initial } of Codex thread ${ thread } is gone`,
      nextStep: 'restore the folder or start a new Codex thread in this repository',
    };
  }

  return getMainRoot(active.initial, env) === getMainRoot(cwd, env) ? { kind: 'agent' } : OTHER;
}
