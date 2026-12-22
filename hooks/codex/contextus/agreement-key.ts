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
    throw new Error(`"${ plan }" is not a plan of the form YYYY-MM/topic, the topic in at most `
      + '64 lowercase letters, digits and single hyphens between them');
  }

  const path = getAgreementPath(source.project, plan);
  const directory = dirname(path);

  if (lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() !== true
    || realpathSync(directory) !== directory) {
    throw new Error(`${ directory } is not an existing plan directory reached without a link`);
  }

  const file = lstatSync(path, { throwIfNoEntry: false });

  if (file === undefined) {
    return 'none';
  }

  if (!file.isFile()) {
    throw new Error(`${ path } is not a regular file`);
  }

  const checked = discussion({ ...source, readOnly: true }, plan, false);

  if (checked.status !== 'agreed') {
    throw new Error(`${ path } is not a verified agreement: it is `
      + `${ String(checked.status) }. Settle it through contextus:discussion first`);
  }

  return hashText(JSON.stringify([path, checked.choice, checked.row]));
}
