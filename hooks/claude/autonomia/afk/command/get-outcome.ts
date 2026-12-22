import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPlansDirectory } from '../../../../shared/plan-link/get-plans-directory.ts';
import { getTarget, type Target } from '../../../../shared/settings/get-target.ts';
import { tryReadBugHunt } from '../../../../shared/settings/read-bug-hunt.ts';
import { getAgreementPath } from '../../../../shared/discussion/get-agreement-path.ts';
import {
  getDefaultBranches,
  isDefaultBranch,
} from '../../../shared/afk/state/get-default-branches.ts';
import { getHybridLines } from '../../../shared/hybrid/get-hybrid-lines.ts';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';
import {
  type Branch,
  formatRunText,
  PLAN_FILE,
  RUN_TEXT_TEMPLATE_PATH,
} from './format-run-text.ts';
import { getRunTextPath } from '../state/get-run-text-path.ts';
import { type Handover, parseHandover } from '../../../../shared/afk/parse-handover.ts';
import { getRunConflict } from './get-run-conflict.ts';
import { readBilling } from './read-billing.ts';
import { readPlanSource } from './read-plan-source.ts';
import { readPromptFile } from './read-prompt-file.ts';
import { startRun } from './start-run.ts';
import { getWordOutcome } from './words/get-word-outcome.ts';

export interface Input {
  // The data dir the skill's line gives, which holds the marker that a run is
  // active, and the state directory the marker names, else the one taken from
  // the data dir.
  readonly pluginDataDir: string | undefined;
  readonly dataDir: string | undefined;
  // The arguments after the data dir.
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly time: string;
}

export type Outcome =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

export const USAGE = 'usage: autonomia afk command <dataDir> <sessionId>; give a data dir and '
  + 'an id of letters, digits and hyphens';

// The prompt hook writes the prompt file about 0.1 s before the skill's line.
const PROMPT_WAIT_MS = 2000;
const BRANCHES = 'refs/heads/';

// What /afk prints, from the prompt the prompt hook took as typed: for a
// start, the run text of the run it started, also saved in its run
// directory, or why it did not start; for off and undo, what they did.
export async function getOutcome(input: Input): Promise<Outcome> {
  const { pluginDataDir } = input;
  const [sessionId, ...rest] = input.args;
  const target = getTarget(input.dataDir, sessionId);

  if (target === undefined || pluginDataDir === undefined || rest.length > 0) {
    return { kind: 'failure', detail: USAGE };
  }

  const read = await readPromptFile(pluginDataDir, target.sessionId, PROMPT_WAIT_MS);

  if (read.kind === 'failure') {
    return read;
  }

  const { prompt, projectRoot, workRoot = projectRoot, recordDirectory } = read.file;
  const handover = parseHandover(prompt);

  if (handover === undefined) {
    return { kind: 'failure', detail: 'the prompt file holds no /afk prompt; type /afk again' };
  }

  switch (handover.kind) {
    case 'failure':
      return handover;
    case 'word':
      return getWordOutcome({
        target,
        pluginDataDir,
        projectRoot,
        word: handover.word,
        rest: handover.rest,
        env: input.env,
        time: input.time,
      });
    case 'start':
      return start(target, projectRoot, {
        pluginDataDir,
        handover,
        workRoot,
        recordDirectory,
        env: input.env,
        time: input.time,
      });
  }
}

// workRoot is where the run's git work happens; the plan, the agreement and
// the run directory stay under the project root.
interface StartRequest {
  readonly pluginDataDir: string;
  readonly handover: Extract<Handover, { kind: 'start' }>;
  readonly workRoot: string;
  readonly recordDirectory: string | undefined;
  readonly env: NodeJS.ProcessEnv;
  readonly time: string;
}

function start(target: Target, projectRoot: string, request: StartRequest): Outcome {
  const { dataDir, sessionId } = target;
  const { handover, workRoot } = request;
  const conflict = getRunConflict(target, workRoot, request);

  if (conflict !== undefined) {
    return { kind: 'failure', detail: conflict };
  }

  const plan = readPlanSource(projectRoot, dataDir, sessionId);

  if (plan.kind === 'failure') {
    return plan;
  }

  // Read before the start, so a missing run text, an unreadable remote HEAD or
  // an unreadable bug hunt switch stops the start instead of leaving a run
  // whose text was never printed.
  const template = readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8');
  const hybrid = getHybridLines(target, 'run');
  const defaultBranches = getDefaultBranches(workRoot, request.env);
  const bugHunt = tryReadBugHunt(dataDir, sessionId);

  if (bugHunt.kind === 'unreadable') {
    return { kind: 'failure', detail: bugHunt.detail };
  }

  const started = startRun({
    pluginDataDir: request.pluginDataDir,
    dataDir,
    sessionId,
    projectRoot,
    workRoot,
    recordDirectory: request.recordDirectory,
    startedAt: request.time,
    hours: handover.hours,
    nestedSessions: handover.nestedSessions,
    apiSteps: handover.apiSteps,
    text: handover.text,
    billing: readBilling(request.env),
    plan: plan.choice,
  });

  if (started.kind === 'failure') {
    return started;
  }

  const branch = getBranch(defaultBranches, started.point.branch);
  const agreement = findAgreement(projectRoot, started.state);
  const facts = {
    state: started.state,
    dataDir,
    sessionId,
    branch,
    bugHunt,
    hybrid,
    hasPlanFile: isPlanWritten(projectRoot, started.state),
    agreement,
  };
  const runText = formatRunText(template, facts);

  // Saved, since the pointer after a compaction names this file and the
  // printed text is gone from the context by then.
  writeFileSync(getRunTextPath(started.state.runDirectory), runText);

  return { kind: 'text', text: runText };
}

// Whether the run's plan, or a candidate plan, holds its plan.md.
function isPlanWritten(projectRoot: string, state: RunState): boolean {
  return state.plan !== undefined
    && existsSync(join(getPlansDirectory(projectRoot), state.plan, PLAN_FILE));
}

// The agreement beside the run's plan, or beside a candidate plan, when the
// file exists.
function findAgreement(projectRoot: string, state: RunState): string | undefined {
  if (state.plan === undefined) {
    return undefined;
  }

  const path = getAgreementPath(projectRoot, state.plan);

  return existsSync(path) ? path : undefined;
}

// The branch the restore point recorded, a full ref, and whether it is a
// default branch, which a run is not to commit to.
function getBranch(defaultBranches: readonly string[], ref: string | undefined): Branch {
  if (ref === undefined) {
    return { kind: 'detached' };
  }

  const name = ref.slice(BRANCHES.length);

  return isDefaultBranch(defaultBranches, name)
    ? { kind: 'default', name }
    : { kind: 'other', name };
}
