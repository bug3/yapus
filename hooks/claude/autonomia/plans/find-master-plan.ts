import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SUB_PLANS } from '../../../shared/plan-link/get-plan-file.ts';
import { getPlansDirectory } from '../../../shared/plan-link/get-plans-directory.ts';
import { isTopicName } from '../../../shared/sessions/is-topic-name.ts';

// The heading a master plan holds in place of `## Slices`.
export const MASTER_PLAN_HEADING = '## Sub-plans';

export type MasterPlan =
  | { readonly kind: 'master'; readonly plan: string }
  | { readonly kind: 'none' };

const PLAN_FILE = 'plan.md';
const SECTION = '## ';
// The run of three or more backticks or tildes that opens or closes a code
// fence, after at most three spaces.
const FENCE = /^ {0,3}(`{3,}|~{3,})/u;
// A reference: a run of the characters a path to a plan's directory is
// written in, so `sub-plans/a` is not named by `sub-plans/a-b`.
const REFERENCE = /[a-z0-9./-]+/gu;
// The ending a reference may carry after the directory it names: a trailing
// / or /plan.md, then the dots that end a sentence.
const ENDING = /(?:\/(?:plan\.md)?)?\.*$/u;

interface PlanLine {
  readonly text: string;
  readonly isFenced: boolean;
}

export function isMasterPlan(planText: string): boolean {
  return findHeading(readPlanLines(planText), MASTER_PLAN_HEADING) !== -1;
}

// The master plan of the sub-plan <YYYY-MM>/<topic>/sub-plans/<part>: the
// plan <YYYY-MM>/<topic>, when its plan.md is a master plan whose Sub-plans
// section names sub-plans/<part>, as ./sub-plans/<part> or as the path from
// the month or from .yapus/plans, alone or with a trailing / or /plan.md.
// None for any other plan, or when that plan.md cannot be read, is no master
// plan or does not name the part: a path that cannot be read is no master
// plan, so the logged plan stays. Reads one file and writes none.
export function findMasterPlan(plansDirectory: string, plan: string): MasterPlan {
  const [month = '', masterTopic = '', level, part = '', ...rest] = plan.split('/');

  if (level !== SUB_PLANS || !isTopicName(masterTopic) || !isTopicName(part) || rest.length > 0) {
    return { kind: 'none' };
  }

  let text: string;

  try {
    text = readFileSync(join(plansDirectory, month, masterTopic, PLAN_FILE), 'utf8');
  } catch {
    return { kind: 'none' };
  }

  const local = `${ SUB_PLANS }/${ part }`;
  const forms = [local, `./${ local }`, `${ month }/${ masterTopic }/${ local }`,
    `${ getPlansDirectory('') }/${ month }/${ masterTopic }/${ local }`];
  const references = readSubPlansSection(text).join('\n').match(REFERENCE) ?? [];
  const isNamed = isMasterPlan(text)
    && references.some((written) => forms.includes(written.replace(ENDING, '')));

  return isNamed ? { kind: 'master', plan: `${ month }/${ masterTopic }` } : { kind: 'none' };
}

// The lines of a master plan's Sub-plans section; none when the plan has no
// Sub-plans heading.
export function readSubPlansSection(planText: string): readonly string[] {
  return readPlanSection(planText, MASTER_PLAN_HEADING);
}

// The lines of the plan's section under the heading, a line such as
// `## Slices`, after the first such line outside a code fence and before the
// next section, neither inside a code fence; none when the plan has no such
// heading.
export function readPlanSection(planText: string, heading: string): readonly string[] {
  const lines = readPlanLines(planText);
  const start = findHeading(lines, heading);

  if (start === -1) {
    return [];
  }

  const rest = lines.slice(start + 1);
  const end = rest.findIndex(({ text, isFenced }) => !isFenced && text.startsWith(SECTION));

  return (end === -1 ? rest : rest.slice(0, end))
    .filter(({ isFenced }) => !isFenced)
    .map(({ text }) => text);
}

function findHeading(lines: readonly PlanLine[], heading: string): number {
  return lines.findIndex(({ text, isFenced }) => !isFenced && text.trimEnd() === heading);
}

// The plan's lines, each marked when a code fence holds it, the fence's own
// lines included. A fence closes on a line of nothing but a run of its own
// character at least as long as the one that opened it.
function readPlanLines(planText: string): readonly PlanLine[] {
  let fence: string | undefined;

  return planText.split('\n').map((text) => {
    const marker = FENCE.exec(text)?.[1];
    const isFenced = fence !== undefined || marker !== undefined;

    if (fence === undefined) {
      fence = marker;
    } else if (marker?.startsWith(fence) === true && text.trim() === marker) {
      fence = undefined;
    }

    return { text, isFenced };
  });
}
