import { join } from 'node:path';
import { DONE_OUTCOMES, type Outcome } from '../../../../../shared/afk/finish-limits.ts';
import {
  type OpenAsk, readLastRow, readWait, type Wait, WAIT_FILE,
} from '../../../../../shared/afk/read-wait.ts';
import { writeRecord } from '../../../../../shared/files/write-record.ts';
import { readRunRows } from '../../../../shared/afk/record/read-run-rows.ts';
import { getLiveAsks } from '../../record/get-live-asks.ts';
import { readFinishResults } from '../../report/read-finish-files.ts';
import { getWaitNotice } from '../stop-reasons.ts';

// Writes what the run waits for into its waiting.json, for the status a person asks for, and
// returns the line the screen shows, at a stop that passes as a wait at the ISO time. A stop
// that finds the same wait keeps the time it began. A wait must not fail its stop, so a file
// that cannot be read or written leaves the stop with no line.
export function writeWait(runDirectory: string, time: string): string | undefined {
  try {
    const results = readFinishResults(runDirectory);

    if (results.kind !== 'read') {
      return undefined;
    }

    const { items } = results.value;
    const count = (outcome: Outcome) => items.filter((item) => item.outcome === outcome).length;
    const wait: Wait = {
      since: readWait(runDirectory)?.since ?? time,
      lastRow: readLastRow(runDirectory),
      passed: count('pass'), held: count('held'), total: items.length,
      asks: getOpenAsks(runDirectory, items
        .filter(({ outcome }) => !DONE_OUTCOMES.has(outcome)).map(({ id }) => id)),
    };

    writeRecord(join(runDirectory, WAIT_FILE), wait);

    return getWaitNotice(wait);
  } catch {
    return undefined;
  }
}

// The live asks in the record's order, each with the open items no later ask names again.
function getOpenAsks(runDirectory: string, open: readonly string[]): OpenAsk[] {
  const left = new Set(open);

  return getLiveAsks(readRunRows(runDirectory)).toReversed().flatMap(({ items, question }) => {
    const own = items.filter((id) => left.delete(id));

    return own.length === 0 ? [] : [{ items: own, question }];
  }).toReversed();
}
