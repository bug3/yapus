import type { Target } from '../../../../shared/settings/get-target.ts';
import { type CodexRow, type OutcomeRow, recordAgentRow } from '../../record-agent-row.ts';
import { readAgentRows } from '../../report/read-rows.ts';

// Append a judgment with the job's use, or return false when the session
// has no such ended job. A failure to read or append throws.
export function recordOutcome(
  { dataDir, sessionId }: Target,
  agentId: string,
  outcome: OutcomeRow['outcome'],
): boolean {
  const job = readAgentRows(dataDir).findLast((row): row is CodexRow =>
    row.hook === 'codex' && row.sessionId === sessionId && row.agentId === agentId);

  if (job === undefined) {
    return false;
  }

  recordAgentRow(dataDir, {
    time: new Date().toISOString(),
    hook: 'outcome',
    sessionId,
    subject: job.subject,
    agentId,
    use: job.use,
    outcome,
  });

  return true;
}
