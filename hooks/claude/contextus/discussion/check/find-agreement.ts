import { type Dirent, existsSync, lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getPlansDirectory } from '../../../../shared/plan-link/get-plans-directory.ts';
import { isMonthName } from '../../../../shared/sessions/is-month-name.ts';
import { getAgreementPath } from '../../../../shared/discussion/get-agreement-path.ts';

const MONTH_LENGTH = 'YYYY-MM'.length;

interface Failure {
  readonly kind: 'failure';
  readonly detail: string;
}

export type FoundAgreement = { readonly kind: 'path'; readonly path: string } | Failure;

type ReadMonths = { readonly kind: 'months'; readonly names: readonly string[] } | Failure;

// The path of the topic's agreement.md, whether the file exists or not: in
// the newest month directory that holds a directory of the topic, as the
// plan-writer finds its topic, else under the UTC month of the time. A link
// named as a month or a topic is no directory. A plans directory or a topic
// entry that cannot be read is a failure; no plans directory is no month.
export function findAgreement(projectRoot: string, topic: string, time: string): FoundAgreement {
  const plansDirectory = getPlansDirectory(projectRoot);
  const months = readMonths(plansDirectory);

  if (months.kind === 'failure') {
    return months;
  }

  for (const month of months.names) {
    const topicPath = join(plansDirectory, month, topic);

    try {
      if (lstatSync(topicPath, { throwIfNoEntry: false })?.isDirectory() === true) {
        return { kind: 'path', path: getAgreementPath(projectRoot, `${ month }/${ topic }`) };
      }
    } catch (error) {
      return { kind: 'failure', detail: `cannot read ${ topicPath }: ${ getFirstLine(error) }` };
    }
  }

  const month = new Date(time).toISOString().slice(0, MONTH_LENGTH);

  return { kind: 'path', path: getAgreementPath(projectRoot, `${ month }/${ topic }`) };
}

// The names of the month directories in the plans directory, newest first.
function readMonths(plansDirectory: string): ReadMonths {
  if (!existsSync(plansDirectory)) {
    return { kind: 'months', names: [] };
  }

  let entries: Dirent[];

  try {
    entries = readdirSync(plansDirectory, { withFileTypes: true });
  } catch (error) {
    return {
      kind: 'failure',
      detail: `cannot read ${ plansDirectory }: ${ getFirstLine(error) }`,
    };
  }

  const names = entries
    .filter((entry) => entry.isDirectory() && isMonthName(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse();

  return { kind: 'months', names };
}
