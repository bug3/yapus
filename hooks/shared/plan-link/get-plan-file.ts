import { isAbsolute, relative, sep } from 'node:path';
import { getPlansDirectory } from './get-plans-directory.ts';
import { isMonthName } from '../sessions/is-month-name.ts';
import { isTopicName } from '../sessions/is-topic-name.ts';

// A file of a plan: the plan as <YYYY-MM>/<topic> or, for a deep sub-plan,
// <YYYY-MM>/<topic>/sub-plans/<part>, and the file's path below the plan's
// directory.
export interface PlanFile {
  readonly plan: string;
  readonly file: string;
}

// The folder of a master plan's directory that holds its deep sub-plans.
export const SUB_PLANS = 'sub-plans';

// The plan file at the absolute path, or undefined for a path that is not
// below <projectRoot>/.yapus/plans/<month>/<topic>/: a file of another root,
// a file directly in a month. A file below the topic's sub-plans/<part>/ is
// a file of that sub-plan. The paths are compared as text, so one that
// reaches the root through a link is none.
export function getPlanFile(projectRoot: string, filePath: string): PlanFile | undefined {
  if (!isAbsolute(filePath)) {
    return undefined;
  }

  const [month, topic, ...below] = relative(getPlansDirectory(projectRoot), filePath).split(sep);

  if (month === undefined || topic === undefined || below.length === 0) {
    return undefined;
  }

  // A path outside the plans directory starts with '..', which is no month.
  if (!isMonthName(month) || !isTopicName(topic)) {
    return undefined;
  }

  const [level, part = '', ...inPart] = below;

  if (level === SUB_PLANS && isTopicName(part) && inPart.length > 0) {
    return { plan: `${ month }/${ topic }/${ SUB_PLANS }/${ part }`, file: inPart.join('/') };
  }

  return { plan: `${ month }/${ topic }`, file: below.join('/') };
}
