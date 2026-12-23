import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { patchFiles } from '../../session/patch-files.ts';
import type { Hook } from '../../session/read-hook.ts';
import { sources } from '../roles/sources.ts';
import { type AppliedPatch, findProposals } from './find-proposals.ts';
import type { Job } from './ledger.ts';

// The reason to refuse a patch before it runs, or undefined: a worker proposed it, it deletes
// or writes over a whole file that stands, and the files of its job changed since the worker
// read them. The patch tool compares no line of such a file, so the change would be lost
// without a word.
export function getStaleRefusal(hook: Hook): string | undefined {
  const applied = findApplied(hook);

  if (applied === undefined || applied.jobs.length === 0) {
    return undefined;
  }

  const { command, root, jobs } = applied;
  // A move writes over its destination, whose lines the patch never names.
  const lost = patchFiles(command)
    .filter(({ before, after, isAdded, isDeleted }) => isAdded || isDeleted || after !== before)
    .map(({ after }) => after)
    .filter((path) => existsSync(resolve(hook.initial, path)));

  if (lost.length === 0 || jobs.some((job) => isCurrent(root, job))) {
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
function isCurrent(root: string, { paths, tree }: Job): boolean {
  try {
    return sources(root, paths, true).tree === tree;
  } catch {
    return false;
  }
}
