import { homedir } from 'node:os';
import { getBashVerdict, type GuardVerdict } from '../guard/bash/get-bash-verdict.ts';
import { maskApiKeys } from '../guard/bash/get-money-skip.ts';
import type { RunBranch } from '../landing/get-run-branch.ts';
import { getRunDiff } from '../record/get-judge-diff.ts';
import { getLiveAsks } from '../record/get-live-asks.ts';
import { hashReview } from '../record/judge/hash-review.ts';
import type { StoredRow } from '../../../shared/afk/record/read-run-rows.ts';
import type {
  AskedFrom,
  CommandCheck,
  FinishItem,
  ItemResult,
  ReviewCheck,
} from '../../../../shared/afk/finish-limits.ts';
import { getHoldRefusal, type HeldItem } from '../state/get-hold-refusal.ts';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';
import { finishReasons } from './finish-reasons.ts';
import { runFinishCommand } from './run-finish-command.ts';

// The run an item is checked in, the rows of its record, the environment a
// command is both judged by the guard under and run in, the state directory,
// which the guard keeps writes out of as it does the plugin's data directory
// the run state records, the branch a review's diff is read on, and the ISO
// time of the check.
export interface ItemRun {
  readonly state: RunState;
  readonly rows: readonly StoredRow[];
  readonly env: NodeJS.ProcessEnv;
  readonly dataDir: string;
  readonly branch: RunBranch;
  readonly time: string;
}

// The result of an item's own check, before a hold or an ask.
type CheckedResult = ItemResult & { readonly outcome: 'pass' | AskedFrom };

// The last part of a run, left for its last reviews and its report, as a
// share of the run's time and as the most it takes of a long run.
const LAST_SHARE = 0.1;
const MAX_LAST_MS = 45 * 60 * 1000;

// The outcome of one item of finish.json. A command that is the
// text of a skip row of the run, such as the tool and JSON input of a
// skipped MCP call, is guarded by that row and never handed to bash; a
// command the Bash guard would skip, refuse or back up does not run and is
// guarded, with why; any other runs from the run's work root within its limit.
// A review passes or fails by the last verdict row on the item's text and the
// diff of its paths on the run's branch (getRunDiff) as they are now
// (hashReview), and is unjudged without one, with the reviewer that left no
// verdict as its tail (getUnjudged), or, with why as its tail, when the
// repository does not hold the branch finish.json names. A check of the run's
// time passes from getTimeUsedAt on, and fails before with that time as its
// tail. An item whose check the guard kept from running is held
// when a hold row ties it to a guard row getHoldRefusal lets hold it;
// an item whose check ran is never held. An item that neither passes nor is
// held is asked while a live ask of the record (getLiveAsks) names it, with
// the outcome of its check kept as askedFrom, by which the hold word judges
// it; an ask made before the last revision of finish.json names none.
export async function getItemResult(item: FinishItem, run: ItemRun): Promise<ItemResult> {
  const { id } = item;
  const result = await checkItem(item, run);

  if (result.outcome === 'pass') {
    return result;
  }

  if (isHeld({ item, isGuarded: result.outcome === 'guarded' }, run.rows)) {
    return { ...result, outcome: 'held' };
  }

  return isAsked(id, run.rows)
    ? { ...result, outcome: 'asked', askedFrom: result.outcome }
    : result;
}

async function checkItem(item: FinishItem, run: ItemRun): Promise<CheckedResult> {
  const { id, check } = item;

  switch (check.kind) {
    case 'command':
      return checkCommand(id, check, run);
    case 'review':
      return checkReview(item, check, run);
    case 'time-used':
      return checkTime(id, run);
  }
}

function checkTime(id: string, { state, time }: ItemRun): CheckedResult {
  const usedAt = getTimeUsedAt(state);

  return Date.parse(time) >= Date.parse(usedAt)
    ? { id, outcome: 'pass' }
    : { id, outcome: 'fail', tail: usedAt };
}

// The ISO time from which the run's time counts as used: a tenth of it before
// the deadline, and 45 minutes before it at most.
function getTimeUsedAt({ startedAt, deadline }: RunState): string {
  const end = Date.parse(deadline);
  const last = Math.min((end - Date.parse(startedAt)) * LAST_SHARE, MAX_LAST_MS);

  return new Date(end - last).toISOString();
}

async function checkCommand(
  id: string,
  check: CommandCheck,
  run: ItemRun,
): Promise<CheckedResult> {
  const { state, env, rows, dataDir } = run;
  const { workRoot } = state;
  // The door writes a row's command with an API key's value masked, and a
  // row written before the mask holds it as called.
  const masked = maskApiKeys(check.command);
  const skipped = rows.findLast(({ kind, fields }) => kind === 'skip'
    && (fields.command === check.command || fields.command === masked));

  if (skipped !== undefined) {
    return { id, outcome: 'guarded', tail: finishReasons.skippedRow(id, skipped.n) };
  }

  const verdict = getBashVerdict(check.command, {
    cwd: workRoot,
    home: homedir(),
    env,
    run: state,
    dataDir,
    pluginDataDir: state.pluginDataDir,
  });

  if (verdict.kind !== 'pass') {
    return { id, outcome: 'guarded', tail: getGuardReason(id, verdict) };
  }

  const ran = await runFinishCommand(
    check.command,
    { projectRoot: workRoot, env },
    check.limitSeconds,
  );
  const tail = ran.tail === '' ? {} : { tail: ran.tail };

  if (ran.kind === 'timeout') {
    return { id, outcome: 'timeout', ...tail };
  }

  const { exitCode } = ran;
  const code = exitCode === undefined ? {} : { exitCode };

  return { id, outcome: exitCode === 0 ? 'pass' : 'fail', ...code, ...tail };
}

// A skip's own reason says the run lists the command, which only the door's
// skip row does, so a skipped item is told how to get that row and hold on it.
function getGuardReason(id: string, verdict: Exclude<GuardVerdict, { kind: 'pass' }>): string {
  switch (verdict.kind) {
    case 'skip':
      return finishReasons.skipped(id);
    case 'refuse':
      return verdict.reason;

    case 'backup': {
      const [first = '', ...rest] = verdict.paths;

      return finishReasons.backup(first, rest.length);
    }
  }
}

function checkReview({ id, text }: FinishItem, check: ReviewCheck, run: ItemRun): CheckedResult {
  const { state, rows, branch } = run;

  if (branch.kind === 'missing') {
    return { id, outcome: 'unjudged', tail: getMissingBranchReason(branch.name) };
  }

  if (!rows.some((row) => row.kind === 'verdict' && row.fields.item === id)) {
    return getUnjudged(id, rows);
  }

  // A reviewer of an older diff can return after the one of this diff.
  const hash = hashReview(text, getRunDiff(state, branch, check.paths));
  const verdict = rows.findLast(({ kind, fields }) =>
    kind === 'verdict' && fields.item === id && fields.hash === hash);

  return verdict === undefined
    ? getUnjudged(id, rows)
    : { id, outcome: verdict.fields.verdict === 'APPROVE' ? 'pass' : 'fail' };
}

// An unjudged review item, with a tail naming the reviewer that read the
// diff of its last judge row when no verdict of that reviewer follows; one on
// another item shows that it read this diff to compare. The rows cannot tell a
// reviewer still running from one whose return held no verdict line the record
// could read, so the tail names both.
function getUnjudged(id: string, rows: readonly StoredRow[]): CheckedResult {
  const judged = rows.findLast((row) => row.kind === 'judge' && row.fields.item === id);
  const reader = judged === undefined
    ? undefined
    : rows.findLast(({ n, kind, fields }) => n > judged.n && kind === 'judge-agent'
      && fields.item === id && typeof fields.agentId === 'string'
      && !rows.some((row) => row.n > n && row.kind === 'verdict'
        && row.fields.agentId === fields.agentId));
  const agentId = reader?.fields.agentId;
  const diff = judged?.fields.diff;

  return reader === undefined || typeof agentId !== 'string' || typeof diff !== 'string'
    ? { id, outcome: 'unjudged' }
    : {
      id,
      outcome: 'unjudged',
      tail: finishReasons.noVerdict({ id, row: reader.n, agentId, diff }),
    };
}

// The judge word refuses with the same words (apply-record.ts), so a run that
// loops on an unjudged item reads why without judging it first.
function getMissingBranchReason(name: string): string {
  return `finish.json names the branch ${ name }, which the repository does not hold; open it, `
    + 'or name the branch the work lands on as "branch", and revise finish.json';
}

function isHeld(held: HeldItem, rows: readonly StoredRow[]): boolean {
  return rows.some(({ kind, fields }) => kind === 'hold' && fields.item === held.item.id
    && typeof fields.row === 'number' && getHoldRefusal(held, fields.row, rows) === undefined);
}

function isAsked(id: string, rows: readonly StoredRow[]): boolean {
  return getLiveAsks(rows).some(({ items }) => items.includes(id));
}
