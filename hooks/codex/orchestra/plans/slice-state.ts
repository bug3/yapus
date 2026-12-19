import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readRecord } from '../../../shared/files/read-record.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { runGit } from '../../../shared/git/run-git.ts';
import { machineStore } from '../../../shared/store/layout/machine-store.ts';
import { snapshot } from '../jobs/ledger.ts';
import { sources } from '../roles/sources.ts';
import { readPlan, type Plan } from './read-plan.ts';
import type { Slice } from './waves.ts';

export interface Location {
  readonly cwd: string;
  readonly directory: string;
  readonly env: NodeJS.ProcessEnv;
}

export interface SliceState {
  readonly plan: Plan;
  readonly slice: Slice;
  readonly records: string;
  readonly path: string;
  readonly digest: string;
}

export function sliceState(where: Location, path: string, id: string): SliceState {
  const { cwd, env, directory } = where;
  const project = projectIdentity(cwd, env);
  const plan = readPlan(project.primary, path);
  const slice = plan.slices.find((step) => step.id === id);

  if (plan.slices.length === 0) {
    throw new Error('The plan declares no slice. '
      + `Declare ${ id } in a yapus-slices block of ${ path }`);
  }

  if (slice === undefined || !project.git || project.directory === project.primary) {
    throw new Error('Use one declared slice in a linked worktree of the project');
  }

  const digest = createHash('sha256').update(readFileSync(join(project.primary, path)))
    .digest('hex');
  const records = join(machineStore(env.HOME ?? ''), 'projects', project.id, 'slices', digest);
  const file = join(records, `${ id }.json`);

  if (existsSync(file)) {
    throw new Error('This slice already has a completion. Reconcile it before retrying');
  }

  if (plan.policy.planReview) {
    const review = snapshot(directory).jobs.findLast((job) =>
      job.role === 'plan-reviewer' && job.paths?.[0] === path);

    if (review?.verdict !== 'GO' || review.paths === undefined) {
      throw new Error('Obtain GO for this revision of the plan before the first edit');
    }

    // The review keeps one digest over all its inputs, so the message names every input.
    if (sources(project.primary, review.paths).tree !== review.tree) {
      throw new Error(`The plan review's GO covers ${ review.paths.join(', ') }, and one of them `
        + 'changed since. Obtain a fresh GO before the first edit');
    }
  }

  const hidden = slice.needs.find((dependency) => isHidden(records, dependency));

  if (hidden !== undefined) {
    throw new Error(`Land and verify dependency ${ hidden } before starting ${ id }. A completion `
      + `named ${ hidden } is recorded under another digest of plan.md, from an earlier revision `
      + 'of this plan or from another plan: an edit of plan.md hides earlier completions');
  }

  for (const dependency of slice.needs) {
    const receipt = join(records, `${ dependency }.json`);
    const commit = existsSync(receipt) ? readRecord(receipt).commit : undefined;

    if (typeof commit !== 'string' || !/^[0-9a-f]{40,64}$/.test(commit)
      || runGit(['merge-base', '--is-ancestor', commit, 'HEAD'], cwd, env).status !== 0) {
      throw new Error(`Land and verify dependency ${ dependency } before starting ${ id }`);
    }
  }

  return { plan, slice, records, path: file, digest };
}

// Receipts sit in a folder named by the digest of plan.md, so an edit leaves earlier ones
// in a sibling folder; the receipt does not name its plan, so the sibling may be another plan's.
function isHidden(records: string, id: string): boolean {
  const digests = dirname(records);

  return !existsSync(join(records, `${ id }.json`)) && existsSync(digests)
    && readdirSync(digests).some((digest) => existsSync(join(digests, digest, `${ id }.json`)));
}
