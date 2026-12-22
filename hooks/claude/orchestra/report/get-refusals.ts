import type { LaunchRow, ReturnRow, Row } from '../record-agent-row.ts';

// The return gate logs a return over the cap by its own length; every other
// reason it logs is a name that many returns share.
const LENGTH = /^\d+ characters$/u;
const OVER_CAP = 'return over the cap';

// Every reason a launch or a return was refused, with its count, most
// frequent first.
export function getRefusals(rows: readonly Row[]): [string, number][] {
  const reasons = rows
    .filter(isRefused)
    .map((row) => (row.hook === 'return' && LENGTH.test(row.reason) ? OVER_CAP : row.reason));
  const counts = reasons.reduce<Record<string, number>>(
    (tally, reason) => ({ ...tally, [reason]: (tally[reason] ?? 0) + 1 }),
    {},
  );

  return Object.entries(counts).sort(([, left], [, right]) => right - left);
}

function isRefused(row: Row): row is LaunchRow | ReturnRow {
  return (row.hook === 'launch' || row.hook === 'return') && !row.allowed;
}
