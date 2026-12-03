import { readFileSync } from 'node:fs';
import { dirname, relative, sep } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { findMasterPlan } from '../../plans/find-master-plan.ts';
import { getPlansDirectory } from '../../plans/get-plans-directory.ts';
import { isMonthName } from '../../plans/is-month-name.ts';
import { isTopicName } from '../../plans/is-topic-name.ts';
import { readPlans } from '../../recall/read-plans.ts';
import { findSessionFile } from '../../sessions/find-session-file.ts';
import { readMode } from '../../settings/read-mode.ts';
import type { PlanSource } from '../state/read-run-state.ts';

export interface PlanChoice {
  // <YYYY-MM>/<topic> under .yapus/plans, absent with no plan.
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
// in a session delegator is off in, whose log names no plan, the newest
// plan.md under .yapus/plans as a candidate for the main agent to confirm;
// else none. A master plan that cannot be read is a failure.
export function readPlanSource(
  projectRoot: string,
  dataDir: string,
  sessionId: string,
): ReadPlanSource {
  const found = findSessionFile(projectRoot, sessionId);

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

    switch (master.kind) {
      case 'failure':
        return master;
      case 'master':
        return choose(master.plan, 'master');
      case 'none':
        return choose(logged.plan, 'prompt-log');
    }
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
// line and a plan that is no <YYYY-MM>/<topic> name none.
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

  return isMonthName(month) && isTopicName(topic) && rest.length === 0 ? [fields.plan] : [];
}

function choose(plan: string | undefined, planSource: PlanSource): ReadPlanSource {
  return { kind: 'plan', choice: { plan, planSource } };
}
