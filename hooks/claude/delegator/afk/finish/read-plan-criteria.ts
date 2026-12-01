import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPlansDirectory } from '../../plans/get-plans-directory.ts';

const PLAN_FILE = 'plan.md';
const MISSING = 'ENOENT';
const ACCEPTANCE = '## Acceptance';
const SECTION = '## ';
// A criterion as plan-writer numbers it: `- A3. ...`, or `- A2a. ...`.
const CRITERION = /^- (A\d+[a-z]?)\./u;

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
