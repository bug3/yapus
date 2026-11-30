import { homedir } from 'node:os';
import { getBashVerdict, type GuardVerdict } from '../guard/bash/get-bash-verdict.ts';
import { getJudgeDiff } from '../record/get-judge-diff.ts';
import { hashText } from '../record/hash-text.ts';
import type { StoredRow } from '../record/read-run-rows.ts';
import type {
  CommandCheck,
  FinishItem,
  ItemResult,
  ReviewCheck,
} from '../state/finish-limits.ts';
import { getCallerGitEnv } from '../state/get-caller-git-env.ts';
import type { RunState } from '../state/read-run-state.ts';
import { finishReasons } from './finish-reasons.ts';
import { runFinishCommand } from './run-finish-command.ts';

// The run an item is checked in, the rows of its record, and the plugin's
// data directory, which the guard keeps writes out of.
export interface ItemRun {
  readonly state: RunState;
  readonly rows: readonly StoredRow[];
  readonly dataDir: string;
}

// The outcome of one item of finish.json (W4). A command the Bash guard would
// skip, refuse or back up does not run and is guarded, with why; any other
// runs from the project root within its limit. A review passes or fails by
// the item's last verdict row while the diff of its paths since the restore
// point hashes as that verdict's does, and is unjudged otherwise. An item
// that does not pass is held when a hold row ties it to a guard row it may be
// held on (M5, M16).
export async function getItemResult(item: FinishItem, run: ItemRun): Promise<ItemResult> {
  const { id, check } = item;
  const result = check.kind === 'command'
    ? await checkCommand(id, check, run)
    : checkReview(id, check, run);

  return result.outcome !== 'pass' && isHeld(id, run.rows)
    ? { ...result, outcome: 'held' }
    : result;
}

async function checkCommand(id: string, check: CommandCheck, run: ItemRun): Promise<ItemResult> {
  const { state, dataDir } = run;
  const { projectRoot } = state;
  const verdict = getBashVerdict(check.command, {
    cwd: projectRoot,
    home: homedir(),
    env: getCallerGitEnv(process.env),
    run: state,
    dataDir,
  });

  if (verdict.kind !== 'pass') {
    return { id, outcome: 'guarded', tail: getGuardReason(id, verdict) };
  }

  const ran = await runFinishCommand(check.command, projectRoot, check.limitSeconds);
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

function checkReview(id: string, check: ReviewCheck, run: ItemRun): ItemResult {
  const { projectRoot, runId } = run.state;
  const verdict = run.rows.findLast((row) => row.kind === 'verdict' && row.fields.item === id);

  if (verdict === undefined) {
    return { id, outcome: 'unjudged' };
  }

  if (verdict.fields.hash !== hashText(getJudgeDiff(projectRoot, runId, check.paths))) {
    return { id, outcome: 'unjudged' };
  }

  return { id, outcome: verdict.fields.verdict === 'APPROVE' ? 'pass' : 'fail' };
}

// A skip row, or a refuse row whose cause is size: every other refusal names
// a retry.
function isHeld(id: string, rows: readonly StoredRow[]): boolean {
  return rows.some(({ kind, fields }) => {
    if (kind !== 'hold' || fields.item !== id) {
      return false;
    }

    const guard = rows.find(({ n }) => n === fields.row);

    return guard?.kind === 'skip' || (guard?.kind === 'refuse' && guard.fields.cause === 'size');
  });
}
