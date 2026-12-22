import { readFileSync } from 'node:fs';
import { dirname, relative, sep } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { findMasterPlan } from '../../../shared/plans/find-master-plan.ts';
import { SUB_PLANS } from '../../../../shared/plan-link/get-plan-file.ts';
import { getPlansDirectory } from '../../../../shared/plan-link/get-plans-directory.ts';
import { isMonthName } from '../../../../shared/sessions/is-month-name.ts';
import { isTopicName } from '../../../../shared/sessions/is-topic-name.ts';
import { readPlans } from '../../../../shared/sessions/read-plans.ts';
import { findSessionFile } from '../../../../shared/sessions/find-session-file.ts';
import { getHarnessDirectory } from '../../../../shared/sessions/get-session-path.ts';
import { readMode } from '../../../../shared/settings/read-mode.ts';
import type { PlanSource } from '../../../shared/afk/state/read-run-state.ts';

export interface PlanChoice {
  // <YYYY-MM>/<topic> or <YYYY-MM>/<topic>/sub-plans/<part> under
  // .yapus/plans, absent with no plan.
  readonly plan: string | undefined;
  readonly planSource: PlanSource;
}

export type ReadPlanSource =
  | { readonly kind: 'plan'; readonly choice: PlanChoice }
  | { readonly kind: 'failure'; readonly detail: string };

type LastPlan =
  | { readonly kind: 'plan'; readonly plan: string | undefined }
  | { readonly kind: 'failure'; readonly detail: string };

const OFF = 'off';

// The run's plan: the plan of the session's last plan line in its prompt
// log, or the master plan of that plan when it is a sub-plan, since a
// subagent's write lands in the log of the session that launched it; else,
// in a session orchestra is off in, whose log names no plan, the newest
// plan.md under .yapus/plans as a candidate for the main agent to confirm;
// else none.
export function readPlanSource(
  projectRoot: string,
  dataDir: string,
  sessionId: string,
): ReadPlanSource {
  const found = findSessionFile(getHarnessDirectory(projectRoot, 'claude'), sessionId);

  if (found.kind === 'failure') {
    return found;
  }

  const logged: LastPlan = found.kind === 'file'
    ? readLastPlan(found.path)
    : { kind: 'plan', plan: undefined };

  if (logged.kind === 'failure') {
    return logged;
  }

  const plansDirectory = getPlansDirectory(projectRoot);

  if (logged.plan !== undefined) {
    const master = findMasterPlan(plansDirectory, logged.plan);

    return master.kind === 'master'
      ? choose(master.plan, 'master')
      : choose(logged.plan, 'prompt-log');
  }

  const mode = readMode(dataDir, sessionId);

  if (mode.kind !== 'value' || mode.value !== OFF) {
    return choose(undefined, 'none');
  }

  const plans = readPlans(plansDirectory);

  if (plans.kind === 'failure') {
    return plans;
  }

  const [newest] = plans.paths;

  return newest === undefined
    ? choose(undefined, 'none')
    : choose(relative(plansDirectory, dirname(newest)).split(sep).join('/'), 'candidate');
}

// The plan of the last plan line in the prompt log; a prompt line, a damaged
// line and a plan that is no <YYYY-MM>/<topic> or
// <YYYY-MM>/<topic>/sub-plans/<part> name none.
function readLastPlan(path: string): LastPlan {
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return { kind: 'failure', detail: `cannot read ${ path }: ${ getFirstLine(error) }` };
  }

  return { kind: 'plan', plan: text.split('\n').flatMap(readPlanName).at(-1) };
}

function readPlanName(line: string): string[] {
  let fields: unknown;

  try {
    fields = JSON.parse(line);
  } catch {
    return [];
  }

  if (!isRecord(fields) || typeof fields.plan !== 'string') {
    return [];
  }

  const [month = '', topic = '', ...rest] = fields.plan.split('/');
  const [level, part = '', ...below] = rest;
  const isPart = rest.length === 0
    || (level === SUB_PLANS && isTopicName(part) && below.length === 0);

  return isMonthName(month) && isTopicName(topic) && isPart ? [fields.plan] : [];
}

function choose(plan: string | undefined, planSource: PlanSource): ReadPlanSource {
  return { kind: 'plan', choice: { plan, planSource } };
}
