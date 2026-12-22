import { join } from 'node:path';
import { formatRunCommand } from '../../../../shared/shell/format-run-command.ts';
import {
  MAX_ASKED_JUDGE_LAUNCHES,
  MAX_JUDGE_LAUNCHES,
} from '../../../shared/gates/launch/admit-launch.ts';
import { getPlansDirectory } from '../../../../shared/plan-link/get-plans-directory.ts';
import { PLACEHOLDER } from '../../../shared/read-template.ts';
import {
  type BugHunt, describeInvalidBugHunt,
} from '../../../../shared/settings/read-bug-hunt.ts';
import type { ResolvedSetting } from '../../../../shared/settings/resolve-setting.ts';
import { formatCode, formatCodeBlock } from '../../../shared/afk/report/format-code.ts';
import { getNumberWord } from '../report/get-number-word.ts';
import { finishLimits } from '../../../../shared/afk/finish-limits.ts';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';
import { UNCHANGED_STOPS } from '../stop/get-check-answer.ts';
import { UNKNOWN_BILLING } from './read-billing.ts';
import { RUN_LAUNCH_LIMIT } from './start-run.ts';

// The checked-out branch at the handover, by its short name.
export type Branch =
  | { readonly kind: 'default'; readonly name: string }
  | { readonly kind: 'other'; readonly name: string }
  | { readonly kind: 'detached' };

export interface RunFacts {
  readonly state: RunState;
  readonly dataDir: string;
  readonly sessionId: string;
  readonly branch: Branch;
  readonly hybrid: string;
  readonly bugHunt: ResolvedSetting<BugHunt>;
  // Whether the run's plan, or a candidate plan, holds its plan.md: the
  // prompt log names a topic once any file of it is written, such as its
  // agreement before the plan.
  readonly hasPlanFile: boolean;
  // The absolute path of the agreement beside the run's plan, or beside a
  // candidate plan, when it exists.
  readonly agreement: string | undefined;
}

// The run text with its placeholders, beside this module.
export const RUN_TEXT_TEMPLATE_PATH = join(import.meta.dirname, 'run.md');

// The file of a plan's directory the run text names as the plan.
export const PLAN_FILE = 'plan.md';

const RECORD = 'claude/autonomia/afk/record';
const FINISH = 'claude/autonomia/afk/finish';
// The login the guard counts as a subscription; any other is billed.
const SUBSCRIPTION = { authMethod: 'claude.ai', apiProvider: 'firstParty' } as const;
const MS_PER_SECOND = 1000;
const HOUR_MS = 60 * 60 * MS_PER_SECOND;
// The Bash tool's longest foreground timeout, which the run text gives the
// finish check's call; a check whose command limits add up to more runs in
// the background.
const BASH_TIMEOUT_SECONDS = 600;
const HUNDREDTHS = 100;
const OPEN_BRANCH = 'Before your first commit, open a branch named by the project\'s convention '
  + 'and name it in your next message';

// The run text with this run's facts in place of its placeholders: the
// deadline, the run directory, the record and finish command lines with
// absolute paths, the plan, its agreement, the branch, whether nested
// sessions run, the API steps, the bug hunt switch at the handover and the
// handover text; and the limits the run is held to, from the constants that
// hold them.
export function formatRunText(template: string, facts: RunFacts): string {
  const { state } = facts;
  const values: ReadonlyMap<string, string> = new Map([
    ['{deadline}', state.deadline],
    ['{hours}', getHours(state)],
    ['{run-directory}', state.runDirectory],
    ['{record}', getCommandLine(RECORD, facts)],
    ['{finish}', getCommandLine(FINISH, facts)],
    ['{plan}', describePlan(facts)],
    ['{agreement}', describeAgreement(facts.agreement, state)],
    ['{branch}', describeBranch(facts.branch)],
    ['{nested}', describeNested(state)],
    ['{api-steps}', describeApiSteps(state)],
    ['{bug-hunt}', describeBugHunt(facts.bugHunt)],
    ['{hybrid}', facts.hybrid === '' ? '' : ` ${ facts.hybrid }`],
    ['{text}', state.text === undefined ? 'None.' : formatCodeBlock(state.text, '').join('\n')],
    ['{max-seconds}', String(finishLimits.maxSeconds)],
    ['{default-seconds}', String(finishLimits.defaultSeconds)],
    ['{max-total-seconds}', String(finishLimits.maxTotalSeconds)],
    ['{run-launches}', String(RUN_LAUNCH_LIMIT)],
    ['{judge-launches}', getNumberWord(MAX_JUDGE_LAUNCHES)],
    ['{asked-judge-launches}', getNumberWord(MAX_ASKED_JUDGE_LAUNCHES)],
    ['{bash-timeout-ms}', String(BASH_TIMEOUT_SECONDS * MS_PER_SECOND)],
    ['{bash-timeout-seconds}', String(BASH_TIMEOUT_SECONDS)],
    ['{unchanged-stops}', getNumberWord(UNCHANGED_STOPS)],
  ]);

  // One pass, so a value that holds a placeholder's name is left as it is.
  return template.replace(PLACEHOLDER, (placeholder) => values.get(placeholder) ?? placeholder);
}

function getHours(state: RunState): string {
  const hours = (Date.parse(state.deadline) - Date.parse(state.startedAt)) / HOUR_MS;

  return String(Math.round(hours * HUNDREDTHS) / HUNDREDTHS);
}

function getCommandLine(program: string, facts: RunFacts): string {
  return formatRunCommand(program, [facts.dataDir, facts.sessionId]);
}

function describePlan(facts: RunFacts): string {
  const { state } = facts;
  const directory = state.plan === undefined
    ? ''
    : join(getPlansDirectory(state.projectRoot), state.plan);
  const path = formatCode(join(directory, PLAN_FILE));
  // A topic of other files alone, such as research, has no agreement to name.
  const sources = facts.agreement === undefined
    ? 'the conversation and the handover text'
    : 'the agreement, the conversation and the handover text';

  switch (state.planSource) {
    case 'prompt-log':
      return facts.hasPlanFile
        ? `${ path }, the plan this session wrote last.`
        : `${ formatCode(directory) }, the topic this session wrote last; `
          + `its plan.md is not written yet, so the finish list comes from ${ sources }.`;
    case 'master':
      return `${ path }, the master plan of the sub-plan this session wrote last.`;
    case 'candidate':
      return 'none in the prompt log, since orchestra is off in this session; the newest plan '
        + `is ${ path }. Take it as the run's plan when the conversation is about it; `
        + 'otherwise record with `decide` that the run has no plan.';
    case 'none':
      return 'none; the finish list comes from the conversation and the handover text.';
  }
}

function describeAgreement(agreement: string | undefined, state: RunState): string {
  if (agreement === undefined) {
    return 'none.';
  }

  switch (state.planSource) {
    case 'prompt-log':
    case 'master':
      return `${ formatCode(agreement) }, the agreement written with the person before the plan.`;
    case 'candidate':
      return `${ formatCode(agreement) }, the agreement written with the person before the `
        + 'newest plan, beside it. Read it only when you take that plan as the run\'s plan; '
        + 'otherwise the run has no agreement.';
    case 'none':
      return 'none.';
  }
}

function describeBranch(branch: Branch): string {
  switch (branch.kind) {
    case 'default':
      return describeDefaultBranch(formatCode(branch.name));
    case 'other':
      return `${ formatCode(branch.name) }; commit on it. ${
        describeMasterPlanBranch(formatCode(branch.name)) }`;
    case 'detached':
      return `none, HEAD is detached. ${ OPEN_BRANCH }. ${
        describeMasterPlanBranch('the detached HEAD') }`;
  }
}

function describeDefaultBranch(name: string): string {
  return `${ name }, the default branch. ${ OPEN_BRANCH }; no commit of this run lands on ${
    name }. ${ describeMasterPlanBranch(name) }`;
}

// The run text holds no fact of whether the plan is a master plan, so every
// branch line says what a run with one does, and the run reads its plan before
// its first commit.
function describeMasterPlanBranch(name: string): string {
  return `With a master plan, instead keep the checkout on ${ name }, commit nothing on it and `
    + 'build each sub-plan in a worktree on the branch its Sub-plans row names.';
}

function describeNested(state: RunState): string {
  const { authMethod, apiProvider } = state.billing;

  if (!state.nestedSessions) {
    return 'skipped: the person turned them off for this run with `--no-nested`.';
  }

  if (authMethod === SUBSCRIPTION.authMethod && apiProvider === SUBSCRIPTION.apiProvider) {
    return 'allowed: this session runs on a claude.ai subscription, whose limits are not '
      + 'money.';
  }

  if (authMethod === UNKNOWN_BILLING.authMethod && apiProvider === UNKNOWN_BILLING.apiProvider) {
    return 'skipped as money: `claude auth status` could not tell this session\'s login, so it '
      + 'counts as billed.';
  }

  return `skipped as money: this session's login reads ${ formatCode(authMethod) } with `
    + `${ formatCode(apiProvider) }, which is billed otherwise than a claude.ai subscription.`;
}

function describeApiSteps(state: RunState): string {
  const steps = String(state.apiSteps);

  if (state.apiSteps === 0) {
    return `${ steps }: a command whose line names an API key is skipped as money.`;
  }

  return `${ steps }: commands whose line names an API key are let through, each recorded for `
    + 'the report, until that many have been let through; later ones are skipped as money. A '
    + 'nested `claude` session that carries a key is always skipped as money, and so is the '
    + 'check of a finish item that names a key: such an item can only be held.';
}

function describeBugHunt(bugHunt: ResolvedSetting<BugHunt>): string {
  return bugHunt.kind === 'invalid'
    ? describeInvalidBugHunt(formatCode(bugHunt.path))
    : `${ bugHunt.value } (${ bugHunt.source })`;
}
