import { prepareCheck } from '../finish/prepare-check.ts';
import { getLiveAsks } from '../record/get-live-asks.ts';
import { readRunRows, type StoredRow } from '../../../shared/afk/record/read-run-rows.ts';
import { readFinishResults } from '../report/read-finish-files.ts';
import {
  DONE_OUTCOMES,
  type FinishResults,
  isAfterCheck,
  type Outcome,
} from '../../../shared/afk/state/finish-limits.ts';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';
import type { RunRowKind } from '../state/run-row-kinds.ts';

// The rows a newer one of makes the last check stale: a reply ends an ask,
// a revision changes finish.json, a hold or a verdict changes what the next
// check gives an item.
const STALE_KINDS: readonly RunRowKind[] = ['reply', 'revision', 'hold', 'verdict'];

// Whether the run waits for the person on its last finish check, so a stop
// may pass with no check of its own: the check still stands and every item
// of it that neither passes nor is held is held by a live ask (getLiveAsks),
// at least one, an ask recorded after the check included. The check stands
// when finish-results.json reads, no ask a reply or revision row has ended
// gave an item of it its outcome asked, no row of STALE_KINDS comes after it
// (isAfterCheck), since an item asked again after a reply needs the check the
// person's line ends the wait for and a newer hold or verdict needs the
// check that judges it, finish.json passes the form check and the run's
// stamp equals its stamp, as prepareCheck gives both. The form check and the
// stamp, which reads git, come last, so a run that does not wait pays for
// them only in its own check. Writes nothing; a finish-results.json,
// finish.json, record.jsonl or plan.md that exists but cannot be read
// throws, and so does a git command that fails, as in prepareCheck.
export function getWaiting(state: RunState): boolean {
  const results = readFinishResults(state.runDirectory);

  if (results.kind !== 'read') {
    return false;
  }

  const { stamp, items } = results.value;
  const rows = readRunRows(state.runDirectory);
  const asked = new Set(getLiveAsks(rows).flatMap((ask) => ask.items));
  const isEnded = items.some(({ id, outcome }) => outcome === 'asked' && !asked.has(id));
  const outcomes = items.map(({ id, outcome }) => (
    DONE_OUTCOMES.has(outcome) || !asked.has(id) ? outcome : 'asked'
  ));
  const isStale = STALE_KINDS.some((kind) => isLastNewer(rows, kind, results.value));

  if (isEnded || !isWaitingOn(outcomes) || isStale) {
    return false;
  }

  const prepared = prepareCheck(state, rows);

  return prepared.kind === 'ready' && prepared.stamp === stamp;
}

// Whether a run waits on the outcomes of its items: each passes, is held or
// is asked, and one is asked.
export function isWaitingOn(outcomes: readonly Outcome[]): boolean {
  return outcomes.every((outcome) => DONE_OUTCOMES.has(outcome) || outcome === 'asked')
    && outcomes.includes('asked');
}

// Whether the record's last row of the kind comes after the check of the
// results (isAfterCheck).
function isLastNewer(
  rows: readonly StoredRow[],
  kind: RunRowKind,
  results: FinishResults,
): boolean {
  const last = rows.findLast((row) => row.kind === kind);

  return last !== undefined && isAfterCheck(results, { n: last.n, time: last.fields.time });
}
