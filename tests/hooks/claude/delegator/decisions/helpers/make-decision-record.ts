import { join } from 'node:path';
import type { TestContext } from 'node:test';
import {
  appendDecisionRow,
} from '../../../../../../hooks/claude/delegator/decisions/store/append-decision-row.ts';
import type {
  NewDecisionRecordRow,
} from '../../../../../../hooks/claude/delegator/decisions/store/decision-row-kinds.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

// A row to write and the ISO time it is written at, which picks its month
// file.
export interface GivenRow {
  readonly time: string;
  readonly row: NewDecisionRecordRow;
}

export interface DecisionRecord {
  readonly directory: string;
  // The id of each given row, in the order given.
  readonly ids: readonly string[];
}

// A record directory, decisions in a temporary directory removed when the
// test ends, holding the rows written in the order given, each numbered and
// given its id as the store does. With no rows the directory does not exist
// yet, as before a session's first write.
export function makeDecisionRecord(
  t: TestContext,
  rows: readonly GivenRow[] = [],
): DecisionRecord {
  const directory = join(makeTempDir(t), 'decisions');
  const ids = rows.map(({ time, row }) => appendDecisionRow(directory, row, time));

  return { directory, ids };
}
