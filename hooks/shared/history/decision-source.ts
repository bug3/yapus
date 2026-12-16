import { join } from 'node:path';
import type { DecisionRecordRow } from '../decisions/decision-row-kinds.ts';
import { readDecisionRows } from '../decisions/read-decision-rows.ts';

interface Archive {
  readonly origin: string;
  readonly root: string;
}

export function decisionSource(
  archives: readonly Archive[],
  id: string,
  origin?: string,
): DecisionRecordRow | undefined {
  const matches = archives.filter((source) => origin === undefined || origin === source.origin)
    .flatMap((source) => readDecisionRows(join(source.root, 'decisions')).rows)
    .filter((row) => row.id === id);

  if (matches.length > 1) {
    throw new Error(`Ambiguous decision ${ id }. Select one archive and original id`);
  }

  return matches[0];
}
