import { existsSync, readFileSync } from 'node:fs';
import { readRunState } from '../../shared/afk/state/read-run-state.ts';
import { getAgentsPath } from '../../orchestra/record-agent-row.ts';
import { readRowLines } from '../../orchestra/report/read-rows.ts';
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

  const lines = readRowLines(readFileSync(path, 'utf8'));
  const first = lines.findIndex(({ row }) => row?.sessionId === session);
  // The record is appended in time order, so a line that cannot be read
  // counts only after the session's first row: there it may be the session's
  // own resume or launch, and the rows that can be read no longer show
  // whether its writers closed. A line before that row was written before
  // any row of the session that can be read.
  const damaged = lines.filter(({ row }, index) => row === undefined && first >= 0
    && index > first);

  if (damaged.length > 0) {
    throw new Error(`Damaged agent rows after this session's first row in ${ path }: ${
      damaged.map(({ line }) => `line ${ String(line) }`).join(', ')
    }. Check that no subagent of this session still runs, remove those lines and retry`);
  }

  const logs = lines.flatMap(({ row }) => (row?.sessionId === session ? [row] : []));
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
