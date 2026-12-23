import { existsSync, readFileSync } from 'node:fs';
import { isRecord } from '../../../../shared/is-record.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import { getSettingPath, type Leaf } from '../../../../shared/settings/resolve-setting.ts';

// The link of a session that goes on with an earlier session's run, whose
// state stays with the session that started it, so the commands of the run
// text, which name that session, keep working.
export const RUN_SESSION: Leaf = { plugin: 'autonomia', name: 'afk-session.json' };

export interface RunLink {
  // The session that started the run.
  readonly session: string;
  // The run, so that a link never leads to a later run of that session.
  readonly runId: string;
}

// The link of the session, or undefined with none or one that is not a link.
export function readRunLink(dataDir: string, sessionId: string): RunLink | undefined {
  const link = readJson(getSettingPath(dataDir, RUN_SESSION, sessionId));

  return isRecord(link) && isSafeId(link.session) && typeof link.runId === 'string'
    ? { session: link.session, runId: link.runId } : undefined;
}

// Whether the run state at the path is of another run than runId, or gone. A
// file that stands and is no run state is not: its reader has to say so, since
// an active run would otherwise go on with no guard.
export function isOtherRun(path: string, runId: string): boolean {
  const state = readJson(path);

  return isRecord(state) ? state.runId !== runId : !existsSync(path);
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}
