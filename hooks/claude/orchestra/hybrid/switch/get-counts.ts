import { type CodexRow, type OutcomeRow, OUTCOMES } from '../../record-agent-row.ts';
import { readAgentRows } from '../../report/read-rows.ts';

const UNJUDGED = 'not judged';
const WORDS = [...OUTCOMES, UNJUDGED] as const;

// One line per use across all sessions, newest call first. A later word
// replaces the earlier judgment without moving the call. Read errors throw.
export function getCounts(dataDir: string): string {
  const rows = readAgentRows(dataDir);
  const outcomes = new Map(rows.filter((row) => row.hook === 'outcome')
    .map((row) => [getKey(row), row.outcome]));
  const jobs = rows.filter((row) => row.hook === 'codex').reverse();
  const uses = Map.groupBy(jobs, (job) => job.use);

  return Array.from(uses, ([use, calls]) => {
    const counts = Map.groupBy(calls, (job) => outcomes.get(getKey(job)) ?? UNJUDGED);
    const tally = WORDS.filter((word) => counts.has(word))
      .map((word) => `${ String(counts.get(word)?.length) } ${ word }`);
    const total = calls.length === 1 ? '1 call' : `${ String(calls.length) } calls`;

    return `${ use }: ${ total }, ${ tally.join(', ') }\n`;
  }).join('');
}

function getKey({ sessionId, agentId }: CodexRow | OutcomeRow): string {
  return `${ sessionId }/${ agentId }`;
}
