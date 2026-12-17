import { existsSync, readFileSync } from 'node:fs';
import { readRunState } from '../../shared/afk/state/read-run-state.ts';
import { getAgentsPath } from '../../orchestra/record-agent-row.ts';
import { readRowLines } from '../../orchestra/report/read-rows.ts';
import { readReturnWords, RETURN_WORDS_PATH } from '../../orchestra/contract/read-return-words.ts';

// The session key of a row as JSON.stringify writes it in a line of the
// record, with what the line holds of its value and the quote that ends it.
const SESSION_KEY = /"sessionId":"([^"]+)("?)/u;
// Where a row starts inside a line: a brace, its first key and the colon. The
// quote that ends a value ending in a brace is followed by a comma or a
// brace, and a quote inside a value is escaped, so neither reads as a start.
const ROW_START = /(?=\{"[A-Za-z]+":)/u;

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
  // A line that cannot be read may be the session's own resume or launch,
  // and the rows that can be read then no longer show whether its writers
  // closed.
  const damaged = lines.filter(({ row, text }, index) => row === undefined
    && mayHoldRow(text, session, first >= 0 && index > first));

  if (damaged.length > 0) {
    throw new Error(`Damaged agent rows that may be this session's in ${ path }: ${
      damaged.map(({ line }) => `line ${ String(line) }`).join(', ')
    }. Check that no subagent of this session still runs, remove those lines while no other `
    + 'session of that directory runs, and retry');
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

// Whether a line that cannot be read may hold a row of the session. A row cut
// short has no line break, so the row appended after it stands on its line,
// and each piece that starts a row is judged apart, by the session it names
// as the writer wrote the key. A piece that names the session counts wherever
// it stands, and so does one cut inside a session id that the session's id
// starts with; a piece that names another session never counts. A piece cut
// before the first character of a session id counts only after the session's
// first row, since the record is appended in time order.
function mayHoldRow(text: string, session: string, isAfterFirstRow: boolean): boolean {
  return text.split(ROW_START).some((piece) => {
    const named = SESSION_KEY.exec(piece);

    if (named === null) {
      return isAfterFirstRow;
    }

    const [, id, end] = named;

    return end === '"' ? id === session : id !== undefined && session.startsWith(id);
  });
}
