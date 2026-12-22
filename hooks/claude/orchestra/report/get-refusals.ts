import { toAgentType } from '../../shared/to-agent-type.ts';
import type { LaunchRow, ReturnRow, Row } from '../record-agent-row.ts';

// The return gate compares a Codex courier's text and names what differs; it
// sends every other agent back for the length alone.
const CODEX = toAgentType('codex');
const OVER_CAP = 'return over the cap';

// Every reason a launch or a return was refused, with its count, most
// frequent first.
export function getRefusals(rows: readonly Row[]): [string, number][] {
  const reasons = rows
    .filter(isRefused)
    .map((row) => (row.hook === 'return' && row.subject !== CODEX ? OVER_CAP : row.reason));
  const counts = reasons.reduce<Record<string, number>>(
    (tally, reason) => ({ ...tally, [reason]: (tally[reason] ?? 0) + 1 }),
    {},
  );

  return Object.entries(counts).sort(([, left], [, right]) => right - left);
}

function isRefused(row: Row): row is LaunchRow | ReturnRow {
  return (row.hook === 'launch' || row.hook === 'return') && !row.allowed;
}
