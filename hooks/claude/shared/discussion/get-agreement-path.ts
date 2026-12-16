import { join } from 'node:path';
import { getPlansDirectory } from '../../../shared/plan-link/get-plans-directory.ts';

// The agreement of a plan, `<month>/<topic>`, beside its plan.md in the
// project's plans directory.
export function getAgreementPath(projectRoot: string, plan: string): string {
  return join(getPlansDirectory(projectRoot), plan, 'agreement.md');
}
