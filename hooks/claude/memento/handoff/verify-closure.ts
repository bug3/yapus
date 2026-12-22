import { existsSync, readFileSync } from 'node:fs';
import { readRunState } from '../../shared/afk/state/read-run-state.ts';
import { type EndRow, getAgentsPath, type Row } from '../../orchestra/record-agent-row.ts';
import { readRowLines } from '../../orchestra/report/read-rows.ts';
import { readReturnWords, RETURN_WORDS_PATH } from '../../orchestra/contract/read-return-words.ts';

// The session key of a row as JSON.stringify writes it in a line of the
// record, with what the line holds of its value and the quote that ends it.
const SESSION_KEY = /"sessionId":"([^"]+)("?)/u;
// Where a row starts inside a line: a brace, its first key and the colon. The
// quote that ends a value ending in a brace is followed by a comma or a
// brace, and a quote inside a value is escaped, so neither reads as a start.
const ROW_START = /(?=\{"[A-Za-z]+":)/u;

// The agent types whose return orchestra's SubagentStop hook records, as its
// matcher in hooks.json names them; a type outside it never leaves a return
// row, however its subagent ended.
export const RETURN_TYPES = /^orchestra:|^fork$/;

// Throws while a subagent of the session may still write, or while the record
// cannot show it. Returns the types of its background subagents that leave no
// return row, each once, since nothing here can tell whether they have ended.
export function verifyClosure(directory: string, session: string): readonly string[] {
  const afk = readRunState(directory, session);

  if (afk.kind === 'invalid') {
    throw new Error(`${ afk.path } holds no /afk run that can be read; the person checks whether `
      + 'one runs in this session and removes the file when none does, then retry');
  }

  if (afk.kind === 'run' && afk.state.endedAt === undefined) {
    throw new Error('an /afk run is active in this session; the person ends it with /afk off, '
      + 'then retry');
  }

  const path = getAgentsPath(directory);

  if (!existsSync(path)) {
    return [];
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

  const own = lines
    .flatMap(({ line, row }) => (row?.sessionId === session ? [{ line, row }] : []));
  const logs = own.map(({ row }) => row);
  const words = readReturnWords(RETURN_WORDS_PATH);

  if ('violation' in words) {
    throw new Error(words.violation);
  }

  for (const { line, row } of own) {
    if (row.hook === 'launch' && row.allowed && row.toolUseId !== undefined
      && !logs.some((end) => end.hook === 'end' && end.toolUseId === row.toolUseId)) {
      throw new Error(`the launch of ${ row.subject } left no end; check that it does not run, ${
        getRemoval(path, [line]) }`);
    }

    if (isInBackground(row) && RETURN_TYPES.test(row.subject)) {
      const recent = logs.findLast((entry) => (entry.hook === 'return' || entry.hook === 'resume')
        && entry.agentId === row.agentId);

      const launched = own.find((entry) => entry.row.hook === 'launch'
        && entry.row.toolUseId !== undefined && entry.row.toolUseId === row.toolUseId);
      const removal = getRemoval(path, [...launched === undefined ? [] : [launched.line], line]);

      if (recent?.hook !== 'return' || !recent.allowed) {
        throw new Error(`${ row.subject } ${ row.agentId } has left no return; wait for it or, `
          + `when it has ended without one, as at its turn limit, ${ removal }`);
      }

      if (!words.statuses.includes(recent.status)) {
        throw new Error(`${ row.subject } ${ row.agentId } returned with none of ${
          words.statuses.join(', ') }, so it may still wait for something; ask it for its result `
          + `or, when it does not run, ${ removal }`);
      }
    }
  }

  return [...new Set(logs.filter(isInBackground).map(({ subject }) => subject))]
    .filter((subject) => !RETURN_TYPES.test(subject));
}

// The way out of a row that will never change: its lines go by hand.
function getRemoval(path: string, lines: readonly number[]): string {
  return `remove line ${ lines.map(String).join(' and ') } of ${ path } while no other session of `
    + 'that directory runs, then retry';
}

function isInBackground(row: Row): row is EndRow {
  return row.hook === 'end' && row.status === 'async_launched';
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
