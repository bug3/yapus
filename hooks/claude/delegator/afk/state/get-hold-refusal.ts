// A row of the run's record as its number, its kind and every field.
export interface RecordedRow {
  readonly n: number;
  readonly kind: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

// The cause of a refusal an item may be held on; the others, critical-path,
// not-literal and extract-target, name a retry with a narrower path, literal
// paths or another target.
const HOLD_CAUSE = 'size';

// Why row n of the rows cannot hold an item, or undefined when it can (M5,
// M16): a skip row, or a refusal for the size of its copies. The finish check
// counts a hold row and the record program writes one by this one rule.
export function getHoldRefusal(n: number, rows: readonly RecordedRow[]): string | undefined {
  const row = rows.find((candidate) => candidate.n === n);
  const named = `row ${ String(n) }`;

  if (row === undefined) {
    return `${ named } does not exist; hold an item only on a guard's skip or refuse row`;
  }

  if (row.kind === 'refuse' && row.fields.cause !== HOLD_CAUSE) {
    return `${ named } is a refusal whose reason names a retry; retry the step as it says`;
  }

  return row.kind === 'skip' || row.kind === 'refuse'
    ? undefined
    : `${ named } is a ${ row.kind } row; hold an item only on a skip or refuse row`;
}
