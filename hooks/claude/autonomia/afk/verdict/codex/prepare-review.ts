import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUN_FILES } from '../../../../../shared/afk/get-run-directory.ts';
import { readFinishList } from '../../../../shared/afk/record/read-finish-list.ts';
import type { RunState } from '../../../../shared/afk/state/read-run-state.ts';
import { getBoundPlan } from '../../finish/read-plan-criteria.ts';
import { readHandoverCommit } from '../../landing/get-handover-commit.ts';
import { getRunBranch } from '../../landing/get-run-branch.ts';
import { writeRunRows } from '../../record/append-run-row.ts';
import { getRunDiff } from '../../record/get-judge-diff.ts';
import { hashReview } from '../../record/judge/hash-review.ts';

// A Stop needs the current hash even when the item already has a judge.
// Take the tree stamp before acquiring the short-lived record lock.
export function prepareReview(state: RunState, item: string):
  { readonly hash: string } | { readonly failure: string } {
  const { runDirectory } = state;
  const finish = readFinishList(runDirectory);

  if (finish.kind === 'failure') {
    return { failure: finish.reason };
  }

  const { list } = finish;
  const listed = list.items.find(({ id }) => id === item);

  if (listed?.check.kind !== 'review' || listed.check.paths.length === 0) {
    return { failure: `${ item } needs review paths. Revise finish.json` };
  }

  const branch = getRunBranch({ state, list, plan: getBoundPlan(state, list) },
    () => readHandoverCommit(runDirectory));

  if (branch.kind === 'missing') {
    return { failure: `The repository does not hold branch ${ branch.name }. Either open it or `
      + 'name the branch the work lands on and revise finish.json' };
  }

  const patch = getRunDiff(state, branch, listed.check.paths);

  if (patch === '') {
    return { failure: `the diff of ${ item } is empty. Finish the work on the listed paths or `
      + 'check the branch and paths and revise finish.json' };
  }

  const hash = hashReview(listed.text, patch);
  const directory = join(runDirectory, RUN_FILES.judge);
  const diff = join(directory, `${ item }.diff`);

  mkdirSync(directory, { recursive: true });
  writeRunRows(runDirectory, (append, rows) => {
    const last = rows.findLast((row) => row.kind === 'judge' && row.fields.item === item);

    writeFileSync(diff, patch);

    if (last?.fields.hash !== hash || last.fields.diff !== diff) {
      append({ kind: 'judge', item, diff, hash }, new Date().toISOString());
    }
  });

  return { hash };
}
