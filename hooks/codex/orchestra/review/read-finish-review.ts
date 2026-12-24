import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUN_FILES } from '../../../shared/afk/get-run-directory.ts';
import { hashText } from '../../../shared/files/hash-text.ts';
import { readRecord } from '../../../shared/files/read-record.ts';
import { parseLines } from '../../../shared/handoff/session-log.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { codexStateRoot } from '../../../shared/store/layout/machine-store.ts';
import { readSessionRun } from '../../autonomia/afk/read-session-run.ts';
import type { Invocation } from '../register.ts';
import { type Change, readPreparedPatch } from './read-change.ts';

export const FINISH_ITEM = /^F[1-9]\d*$/u;

export interface Review {
  readonly runId: string;
  readonly item: string;
  readonly judgeRow: number;
  readonly hash: string;
}

// The guard and worker read the same judge file. A later judge can replace it,
// so bind the bytes and the criterion to the recorded hash before dispatch.
export function readFinishReview(
  { env, session }: Pick<Invocation, 'env' | 'session'>, item: unknown,
): {
  readonly review: Review;
  readonly criteria: string;
  readonly change: Change;
  readonly root: string;
} {
  if (typeof item !== 'string' || !FINISH_ITEM.test(item)) {
    throw new Error('Name a finishItem such as F1');
  }

  const active = readSessionRun(codexStateRoot(env), session);

  if (active.kind !== 'active') {
    throw new Error('A finishItem needs an active run in this session');
  }

  const { runDirectory, runId, workRoot } = active.run;
  const { items } = readRecord(join(runDirectory, RUN_FILES.finish));
  const listed: unknown = Array.isArray(items)
    ? items.find((entry: unknown) => isRecord(entry) && entry.id === item) : undefined;
  const rows = parseLines(readFileSync(join(runDirectory, RUN_FILES.record), 'utf8'));
  const judge = rows.findLast((row) => row.kind === 'judge' && row.item === item);
  const path = join(runDirectory, RUN_FILES.judge, `${ item }.diff`);

  if (!isRecord(listed) || !isRecord(listed.check) || listed.check.kind !== 'review'
    || typeof listed.text !== 'string' || judge?.diff !== path || typeof judge.n !== 'number'
    || !Number.isSafeInteger(judge.n) || judge.n < 1) {
    throw new Error(`Wait for Stop to prepare the judge for ${ item }`);
  }

  const text = readFileSync(path, 'utf8');
  // Match the record program's hashReview across the hook boundary.
  const hash = hashText(`${ listed.text }\n${ text }`);

  if (judge.hash !== hash) {
    throw new Error(`The judge for ${ item } changed. Wait for Stop to prepare it again`);
  }

  const { directory: root, git: isGit } = projectIdentity(workRoot, env);

  if (!isGit) {
    throw new Error('Cannot locate the repository root for the prepared review');
  }

  return {
    review: { runId, item, judgeRow: judge.n, hash }, criteria: listed.text, root,
    change: readPreparedPatch(root, env, { text, tree: hash }),
  };
}
