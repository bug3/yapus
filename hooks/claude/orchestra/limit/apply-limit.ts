import { LIMIT, readLimit } from '../../../shared/settings/read-limit.ts';
import { writeSetting } from '../../../shared/settings/write-setting.ts';
import type { LimitChange } from './parse-args.ts';

export interface Applied {
  readonly text: string;
}

// Writes the limit to the session's file, or to the global one, and returns
// one line naming the file and the limit now in force for the session with
// its source. A limit file that holds no whole number is named instead.
export function applyLimit(dataDir: string, sessionId: string, change: LimitChange): Applied {
  const path = writeSetting({ dataDir, sessionId }, LIMIT.name, change);
  const inForce = readLimit(dataDir, sessionId);
  const state = inForce.kind === 'value'
    ? `this session's launch limit is ${ String(inForce.value) } (${ inForce.source })`
    : `${ inForce.path } holds no whole number, so launches are refused`;

  return { text: `wrote ${ path }; ${ state }\n` };
}
