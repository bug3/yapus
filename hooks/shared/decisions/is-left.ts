import type { BoxRow } from './decision-row-kinds.ts';

// Whether a box answer left the recommendation: another option while one was
// recommended, or the person's own text while one was. Own text with no
// recommendation shown left none.
export function isLeft(row: Pick<BoxRow, 'form' | 'recommended'>): boolean {
  switch (row.form) {
    case 'other-option':
      return true;
    case 'own-text':
      return row.recommended.length > 0;
    case 'took-recommended':
    case 'no-recommendation':
      return false;
  }
}
