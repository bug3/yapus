import { isAbsolute } from 'node:path';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import type { Target } from '../../../../shared/settings/get-target.ts';

export interface Call extends Target {
  readonly agentId: string;
  readonly projectRoot: string;
  readonly transcript: string;
}

export function parseCall(args: readonly unknown[]): Call | undefined {
  const [dataDir, sessionId, agentId, projectRoot, transcript] = args;

  if (args.length !== 5 || !isSafeId(sessionId) || !isSafeId(agentId)
    || typeof dataDir !== 'string' || !isAbsolute(dataDir)
    || typeof projectRoot !== 'string' || !isAbsolute(projectRoot)
    || typeof transcript !== 'string' || !isAbsolute(transcript)
    || !transcript.endsWith('.jsonl')) {
    return undefined;
  }

  return { dataDir, sessionId, agentId, projectRoot, transcript };
}
