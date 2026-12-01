import { join } from 'node:path';
import { MAX_JUDGE_LAUNCHES } from '../../../gates/launch/admit-launch.ts';
import { getPlansDirectory } from '../../plans/get-plans-directory.ts';
import { formatCode, formatCodeBlock } from '../report/format-code.ts';
import { finishLimits } from '../state/finish-limits.ts';
import type { RunState } from '../state/read-run-state.ts';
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
}

// The run text with its placeholders, beside this module.
export const RUN_TEXT_TEMPLATE_PATH = join(import.meta.dirname, 'run.md');

// The file in the run directory that holds the run text the start printed,
// for the main agent to read again after a compaction.
export const RUN_TEXT_FILE = 'run.md';

// The runner the plugin's hook commands call, beside the hook tree.
const RUN_SH = join(import.meta.dirname, '..', '..', '..', '..', 'run.sh');
const RECORD = 'claude/delegator/afk/record';
const FINISH = 'claude/delegator/afk/finish';
const PLAN_FILE = 'plan.md';
// The login the guard counts as a subscription; any other is billed.
const SUBSCRIPTION = { authMethod: 'claude.ai', apiProvider: 'firstParty' } as const;
const MS_PER_SECOND = 1000;
const HOUR_MS = 60 * 60 * MS_PER_SECOND;
// The Bash tool's longest foreground timeout, which the run text gives the
// finish check's call; a check whose command limits add up to more runs in
// the background.
const BASH_TIMEOUT_SECONDS = 600;
const HUNDREDTHS = 100;
const PLACEHOLDER = /\{[a-z-]+\}/gu;
// A word the shell reads as itself, with no quoting.
const PLAIN_WORD = /^[\w./-]+$/u;
const NUMBER_WORDS: readonly string[] = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
];

// The run text with this run's facts in place of its placeholders: the
// deadline, the run directory, the record and finish command lines with
// absolute paths, the plan, the branch, whether nested sessions run, and the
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
    ['{plan}', describePlan(state)],
    ['{branch}', describeBranch(facts.branch)],
    ['{nested}', describeNested(state)],
    ['{text}', state.text === undefined ? 'None.' : formatCodeBlock(state.text, '').join('\n')],
    ['{max-seconds}', String(finishLimits.maxSeconds)],
    ['{default-seconds}', String(finishLimits.defaultSeconds)],
    ['{max-total-seconds}', String(finishLimits.maxTotalSeconds)],
    ['{run-launches}', String(RUN_LAUNCH_LIMIT)],
    ['{judge-launches}', getNumberWord(MAX_JUDGE_LAUNCHES)],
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
  return ['bash', RUN_SH, program, facts.dataDir, facts.sessionId].map(quoteWord).join(' ');
}

function describePlan(state: RunState): string {
  const path = state.plan === undefined
    ? ''
    : formatCode(join(getPlansDirectory(state.projectRoot), state.plan, PLAN_FILE));

  switch (state.planSource) {
    case 'prompt-log':
      return `${ path }, the plan this session wrote last.`;
    case 'candidate':
      return 'none in the prompt log, since delegator is off in this session; the newest plan '
        + `is ${ path }. Take it as the run's plan when the conversation is about it; `
        + 'otherwise record with `decide` that the run has no plan.';
    case 'none':
      return 'none; the finish list comes from the conversation and the handover text.';
  }
}

function describeBranch(branch: Branch): string {
  switch (branch.kind) {
    case 'default':
      return describeDefaultBranch(formatCode(branch.name));
    case 'other':
      return `${ formatCode(branch.name) }; commit on it.`;
    case 'detached':
      return 'none, HEAD is detached.';
  }
}

function describeDefaultBranch(name: string): string {
  return `${ name }, the default branch. Before your first commit, open a branch named by `
    + "the project's convention and name it in your next message; no commit of this run "
    + `lands on ${ name }.`;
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

// The number as a word below ten, as the run text writes it, or in digits.
function getNumberWord(value: number): string {
  return NUMBER_WORDS[value] ?? String(value);
}

function quoteWord(word: string): string {
  return PLAIN_WORD.test(word) ? word : `'${ word.replaceAll("'", "'\\''") }'`;
}
