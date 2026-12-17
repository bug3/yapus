import { existsSync, readFileSync } from 'node:fs';
import { readRunState } from '../../shared/afk/state/read-run-state.ts';
import { getAgentsPath } from '../../orchestra/record-agent-row.ts';
import { readRows } from '../../orchestra/report/read-rows.ts';
import { readReturnWords, RETURN_WORDS_PATH } from '../../orchestra/contract/read-return-words.ts';

export function verifyClosure(directory: string, session: string): void {
  const afk = readRunState(directory, session);

  if (afk.kind === 'invalid' || (afk.kind === 'run' && afk.state.endedAt === undefined)) {
    throw new Error('Reconcile or stop the AFK run before transferring ownership');
  }

  const path = getAgentsPath(directory);

  if (!existsSync(path)) {
    return;
  }

  const { rows, skipped } = readRows(readFileSync(path, 'utf8'));

  // A row that cannot be read may be the session's own resume or launch, so
  // the rows that can be read no longer show whether its writers closed.
  if (skipped > 0) {
    throw new Error(`An agent row is damaged in ${ path }. Reconcile before releasing`);
  }

  const logs = rows.filter((entry) => entry.sessionId === session);
  const words = readReturnWords(RETURN_WORDS_PATH);

  if ('violation' in words) {
    throw new Error(words.violation);
  }

  for (const row of logs) {
    if (row.hook === 'launch' && row.allowed && row.toolUseId !== undefined
      && !logs.some((end) => end.hook === 'end' && end.toolUseId === row.toolUseId)) {
      throw new Error('A launch has not reported its state. Reconcile before releasing');
    }

    if (row.hook === 'end' && row.status === 'async_launched') {
      const recent = logs.findLast((entry) => (entry.hook === 'return' || entry.hook === 'resume')
        && entry.agentId === row.agentId);

      if (recent?.hook !== 'return' || !recent.allowed
        || !words.statuses.includes(recent.status)) {
        throw new Error('A Claude writer has not closed. Wait for its return before releasing');
      }
    }
  }
}
