import { isRecord } from '../../../../../shared/is-record.ts';
import type { RunState } from '../../../../shared/afk/state/read-run-state.ts';
import { writeRunRows } from '../../record/append-run-row.ts';
import { judgeIds } from '../../record/judge/judge-ids.ts';

// A later judge may already have replaced the patch. Match the row the
// worker actually read and deduplicate by job under the record lock.
export function writeVerdicts(
  state: RunState, verdicts: readonly unknown[],
): void {
  const time = new Date().toISOString();

  writeRunRows(state.runDirectory, (append, rows) => {
    const recorded = new Set(rows.filter(({ kind }) => kind === 'verdict')
      .map(({ fields }) => fields.agentId));

    for (const review of verdicts.filter(isRecord)) {
      const { agentId, item, hash, judgeRow, verdict } = review;

      if (typeof agentId !== 'string' || recorded.has(agentId)
        || typeof item !== 'string' || !judgeIds.item.test(item) || typeof hash !== 'string'
        || (verdict !== 'APPROVE' && verdict !== 'REWORK')
        || !rows.some(({ n, kind, fields }) => n === judgeRow && kind === 'judge'
          && fields.item === item && fields.hash === hash)) {
        continue;
      }

      append({ kind: 'verdict', agentId, item, hash, verdict }, time);
      recorded.add(agentId);
    }
  });
}
