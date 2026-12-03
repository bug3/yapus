import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { isTopicName } from './is-topic-name.ts';

// The heading a master plan holds in place of `## Slices`.
export const MASTER_PLAN_HEADING = '## Sub-plans';

export type MasterPlan =
  | { readonly kind: 'master'; readonly plan: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'failure'; readonly detail: string };

const PLAN_FILE = 'plan.md';
const MISSING = 'ENOENT';
const FIELD = '_';
const SECTION = '## ';
// The run of three or more backticks or tildes that opens or closes a code
// fence, after at most three spaces.
const FENCE = /^ {0,3}(`{3,}|~{3,})/u;
// The characters of a topic name; a topic is named where it stands between
// two characters outside them, so `x_y` is not named by `x_y-z`.
const NOT_TOPIC = /[^a-z0-9_-]+/u;

interface PlanLine {
  readonly text: string;
  readonly isFenced: boolean;
}

export function isMasterPlan(planText: string): boolean {
  return findHeading(readPlanLines(planText)) !== -1;
}

// The master plan of the plan <YYYY-MM>/<topic>: the topic with its last
// _<part> field removed, in the same month, when its plan.md is a master plan
// whose Sub-plans section names the topic. None when the topic has no shorter
// topic, its plan.md is missing, is no master plan or does not name the
// topic; a failure with the path when plan.md cannot be read otherwise.
// Reads one file and writes none.
export function findMasterPlan(plansDirectory: string, plan: string): MasterPlan {
  const [month = '', topic = ''] = plan.split('/');
  const fieldStart = topic.lastIndexOf(FIELD);
  const masterTopic = topic.slice(0, fieldStart);

  if (fieldStart === -1 || !isTopicName(masterTopic)) {
    return { kind: 'none' };
  }

  const path = join(plansDirectory, month, masterTopic, PLAN_FILE);
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === MISSING
      ? { kind: 'none' }
      : { kind: 'failure', detail: `cannot read ${ path }: ${ getFirstLine(error) }` };
  }

  const isNamed = isMasterPlan(text)
    && readSubPlansSection(text).join('\n').split(NOT_TOPIC).includes(topic);

  return isNamed ? { kind: 'master', plan: `${ month }/${ masterTopic }` } : { kind: 'none' };
}

// The lines of a master plan's Sub-plans section, after its heading and
// before the next section, neither inside a code fence.
export function readSubPlansSection(planText: string): readonly string[] {
  const lines = readPlanLines(planText);
  const rest = lines.slice(findHeading(lines) + 1);
  const end = rest.findIndex(({ text, isFenced }) => !isFenced && text.startsWith(SECTION));

  return (end === -1 ? rest : rest.slice(0, end)).map(({ text }) => text);
}

function findHeading(lines: readonly PlanLine[]): number {
  return lines.findIndex(({ text, isFenced }) =>
    !isFenced && text.trimEnd() === MASTER_PLAN_HEADING);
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
