import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPlansDirectory } from '../../plans/get-plans-directory.ts';
import type { FinishList } from '../state/finish-limits.ts';
import type { RunState } from '../state/read-run-state.ts';

const PLAN_FILE = 'plan.md';
const MISSING = 'ENOENT';
const ACCEPTANCE = '## Acceptance';
const SECTION = '## ';
// A criterion as plan-writer numbers it: `- A3. ...`, or `- A2a. ...`.
const CRITERION = /^- (A\d+[a-z]?)\./u;

// The plan the run is bound to. A candidate plan, the newest one when the
// prompt log names none, binds the run only once the run takes it, that is
// once an item of the finish list names one of its criteria; until then the
// run may have no plan, as the run text lets it record, and no list binds it.
export function getBoundPlan(state: RunState, list: FinishList | undefined): string | undefined {
  const { plan, planSource, projectRoot } = state;

  if (plan === undefined || planSource !== 'candidate') {
    return plan;
  }

  const criteria = readPlanCriteria(projectRoot, plan);
  const isTaken = list?.items
    .some(({ criterion }) => criterion !== undefined && criteria.includes(criterion)) ?? false;

  return isTaken ? plan : undefined;
}

// The ids of the acceptance criteria of the plan <YYYY-MM>/<topic>, in the
// order its Acceptance section lists them; none when it has no plan.md.
export function readPlanCriteria(projectRoot: string, plan: string): readonly string[] {
  let text: string;

  try {
    text = readFileSync(join(getPlansDirectory(projectRoot), plan, PLAN_FILE), 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return [];
    }

    throw error;
  }

  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.trimEnd() === ACCEPTANCE);

  if (start === -1) {
    return [];
  }

  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith(SECTION));

  return (end === -1 ? rest : rest.slice(0, end))
    .map((line) => CRITERION.exec(line)?.[1])
    .filter((id) => id !== undefined);
}
