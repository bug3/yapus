import { type FinishResults, isAfterCheck } from '../../../../shared/afk/finish-limits.ts';
import type { ReportRow } from './read-report-rows.ts';

// What the results of the last finish check are followed by when finish.json was revised after
// it, since the report's texts are then the revised ones and the outcomes are not; else ''.
export function getRevisedNote(rows: readonly ReportRow[], results: FinishResults): string {
  const revision = rows.findLast((row) => row.kind === 'revision' && isAfterCheck(results, row));

  return revision === undefined ? '' : `, before row ${ String(revision.n) } revised the list`;
}
