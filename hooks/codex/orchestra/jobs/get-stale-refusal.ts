import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Hook } from '../../session/read-hook.ts';
import { sources } from '../roles/sources.ts';
import { type AppliedPatch, findProposals } from './find-proposals.ts';
import type { Job } from './ledger.ts';

// The headers after which the patch tool writes or deletes a whole file; a move writes over
// its destination. A content line opens with a sign or a space, so none reads as a header.
const WHOLE_FILE = /^\*\*\* (?:(?:Add|Delete) File|Move to): (.+)$/gm;

// The reason to refuse a patch before it runs, or undefined: a worker proposed it, it deletes
// or writes over a whole file that stands, and the files of its job changed since the worker
// read them. The patch tool compares no line of such a file, so the change would be lost
// without a word.
export function getStaleRefusal(hook: Hook): string | undefined {
  const applied = findApplied(hook);

  if (applied === undefined) {
    return undefined;
  }

  const { command, root, jobs } = applied;
  const current = new Map<string, boolean>();
  const fresh = (job: Job): boolean => {
    const isFresh = current.get(job.id) ?? isCurrentProposal(root, job);

    current.set(job.id, isFresh);

    return isFresh;
  };

  // Claude proposes complete files, so even a matching update hunk may leave changes
  // outside it that the job never read.
  if (applied.matching.some((group) => group.length > 0 && !group.some(fresh))) {
    return 'The files of this Claude proposal changed. Read them and start the job again';
  }

  const lost = Array.from(command.matchAll(WHOLE_FILE), ([, path = '']) => path)
    .filter((path) => existsSync(resolve(hook.initial, path)));

  if (jobs.length === 0 || lost.length === 0 || jobs.some(fresh)) {
    return undefined;
  }

  return 'yapus orchestra: the files of this proposal changed since its worker read them, and it '
    + `would delete or overwrite ${ lost.join(', ') }; read the change, then start the job again`;
}

// A ledger that cannot be read names no worker, and a patch of no known worker passes.
function findApplied(hook: Hook): AppliedPatch | undefined {
  try {
    return findProposals(hook);
  } catch {
    return undefined;
  }
}

// Whether the job's files are as its worker read them; a file that can no longer be read as
// a source, such as one that became a link, is not.
export function isCurrentProposal(root: string, { paths, tree, use }: Job): boolean {
  try {
    return sources(root, paths, use === undefined || use === 'hands').tree === tree;
  } catch {
    return false;
  }
}
