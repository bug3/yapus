import { lstatSync, realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { getAgreementPath } from '../../shared/discussion/get-agreement-path.ts';
import { hashText } from '../../shared/files/hash-text.ts';
import { discussion } from './discussion.ts';
import { validPlan } from './valid-plan.ts';

// A standalone lookup needs no new decision. Once a discussion exists its
// binding must still hold, including when the parent later writes the report.
export function agreementKey(
  source: { home: string; env: NodeJS.ProcessEnv; project: string; session: string },
  plan: string,
): string {
  if (!validPlan(plan)) {
    throw new Error('Name an existing YYYY-MM/topic plan');
  }

  const path = getAgreementPath(source.project, plan);
  const directory = dirname(path);

  if (lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() !== true
    || realpathSync(directory) !== directory) {
    throw new Error('Use an existing plan directory without links');
  }

  const file = lstatSync(path, { throwIfNoEntry: false });

  if (file === undefined) {
    return 'none';
  }

  if (!file.isFile()) {
    throw new Error('Use a regular project agreement');
  }

  const checked = discussion({ ...source, readOnly: true }, plan, false);

  if (checked.status !== 'agreed') {
    throw new Error('Obtain a verified agreement through contextus:discussion first');
  }

  return hashText(JSON.stringify([path, checked.choice, checked.row]));
}
