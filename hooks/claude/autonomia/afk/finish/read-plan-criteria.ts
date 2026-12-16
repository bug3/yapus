import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getPlansDirectory } from '../../../../shared/plan-link/get-plans-directory.ts';
import type { FinishList } from '../../../shared/afk/state/finish-limits.ts';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';
import type { PlanCriteria } from './get-form-refusal.ts';

const PLAN_FILE = 'plan.md';
const MISSING = 'ENOENT';
const ACCEPTANCE = '## Acceptance';
const SECTION = '## ';
// A criterion as plan-writer numbers it: `- A3. ...`, or `- A2a. ...`.
const CRITERION = /^- (A\d+[a-z]?)\./u;

// The plan a run is bound to and its criteria, in the order its Acceptance
// section lists them, with the text of its plan.md, all from one read; the
// text undefined and no criteria when plan.md is missing.
export interface BoundPlan extends PlanCriteria {
  readonly text: string | undefined;
}

// The plan the run is bound to, under the project's plans directory. A
// candidate plan, the newest one when the prompt log names none, binds the run
// only once the run takes it, that is once an item of the finish list names
// one of its criteria; until then the run may have no plan, as the run text
// lets it record, and no list binds it. A plan.md that cannot be read, but
// for a missing one, throws with its path.
export function getBoundPlan(
  state: RunState,
  list: FinishList | undefined,
): BoundPlan | undefined {
  const { plan, planSource, projectRoot } = state;

  if (plan === undefined) {
    return undefined;
  }

  const text = readPlanText(join(getPlansDirectory(projectRoot), plan, PLAN_FILE));
  const criteria = text === undefined ? [] : readPlanCriteria(text);
  const isTaken = planSource !== 'candidate' || (list?.items
    .some(({ criterion }) => criterion !== undefined && criteria.includes(criterion)) ?? false);

  return isTaken ? { plan, text, criteria } : undefined;
}

// The text of plan.md, or undefined when it is missing.
function readPlanText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return undefined;
    }

    throw new Error(`cannot read ${ path }: ${ getFirstLine(error) }`, { cause: error });
  }
}

// The ids of the acceptance criteria of a plan's text, in the order its
// Acceptance section lists them; none when it has no such section.
export function readPlanCriteria(text: string): readonly string[] {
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
