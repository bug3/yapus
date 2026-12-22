import { isAbsolute } from 'node:path';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import type { Target } from '../../../../shared/settings/get-target.ts';
import type { SessionPaths } from '../brief/get-own-worktree.ts';

export interface Call extends Target, SessionPaths {
  readonly agentId: string;
  readonly transcript: string;
}

export function parseCall(args: readonly unknown[]): Call | undefined {
  const [dataDir, sessionId, agentId, projectRoot, transcript, cwd] = args;

  if (args.length !== 6 || !isSafeId(sessionId) || !isSafeId(agentId)
    || typeof dataDir !== 'string' || !isAbsolute(dataDir)
    || typeof projectRoot !== 'string' || !isAbsolute(projectRoot)
    || typeof transcript !== 'string' || !isAbsolute(transcript)
    || typeof cwd !== 'string' || !isAbsolute(cwd)
    || !transcript.endsWith('.jsonl')) {
    return undefined;
  }

  return { dataDir, sessionId, agentId, projectRoot, transcript, cwd };
}
