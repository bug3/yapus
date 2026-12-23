import { isRecord } from '../../../../shared/is-record.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import { appendRunRow } from '../record/append-run-row.ts';
import { readRunRows, type StoredRow } from '../../../shared/afk/record/read-run-rows.ts';
import { readRunState } from '../../../shared/afk/state/read-run-state.ts';
import type { VerdictRow } from '../state/run-row-kinds.ts';
import { NO_STATE_DIRECTORY } from '../../../../shared/state/resolve-state-directory.ts';

export interface Input {
  readonly stdinText: string;
  // The state directory, where the session's run state lives.
  readonly dataDir: string | undefined;
  readonly time: string;
}

// The verdict row written, or why the return records none.
export type RecordedVerdict =
  | { readonly kind: 'recorded'; readonly n: number }
  | { readonly kind: 'none'; readonly why: string };

// Writes a verdict row when a reviewer's return judges a finish item of the
// session's active run: the first of the diffs getCandidates gives, by its item
// and hash, and the verdict on the line after the status word. A return without
// a verdict line, of a reviewer that read no item's diff, or with an APPROVE
// that could mean several, records nothing.
export function recordVerdict(input: Input): RecordedVerdict {
  const stop = parseStop(input.stdinText);

  if (stop === undefined) {
    return none('stdin is not a subagent stop with session_id, agent_id and its return');
  }

  if (input.dataDir === undefined || input.dataDir === '') {
    return none(NO_STATE_DIRECTORY);
  }

  const read = readRunState(input.dataDir, stop.sessionId);

  if (read.kind !== 'run' || read.state.endedAt !== undefined) {
    return none('the session has no active afk run');
  }

  const verdict = getVerdict(stop.message);

  if (verdict === undefined) {
    return none('the return has no APPROVE or REWORK on the line after its status word');
  }

  const { runDirectory } = read.state;
  const { agentId } = stop;
  const candidates = getCandidates(readRunRows(runDirectory), agentId);
  const { item, hash } = candidates[0]?.fields ?? {};

  if (typeof item !== 'string' || typeof hash !== 'string') {
    return none(`agent ${ agentId } read no judge diff of the run`);
  }

  // A wrong APPROVE would pass an item nobody judged, a wrong REWORK only has it read again.
  if (candidates.length > 1 && verdict === 'APPROVE') {
    const items = candidates.map(({ fields }) => String(fields.item)).join(', ');

    return none(`agent ${ agentId } read the diffs of ${ items } and its APPROVE names none; `
      + 'judge each with a reviewer of its own');
  }

  const n = appendRunRow(
    runDirectory,
    { kind: 'verdict', item, verdict, hash, agentId },
    input.time,
  );

  return { kind: 'recorded', n };
}

// The rows that name the diffs the agent's return can be about, by item in the
// order it opened them, each with the version it read last. A reviewer can open
// another item's diff to compare, so of the diffs it read since its last verdict
// those that wait for a verdict stand for all, when there are any. A return with
// no reading since that verdict repeats it.
function getCandidates(rows: readonly StoredRow[], agentId: string): readonly StoredRow[] {
  const ofAgent = rows.filter(({ fields }) => fields.agentId === agentId);
  const last = ofAgent.findLast(({ kind }) => kind === 'verdict');
  const reads = ofAgent.filter(({ n, kind }) =>
    kind === 'judge-agent' && (last === undefined || n > last.n));

  if (reads.length === 0) {
    return last === undefined ? [] : [last];
  }

  const judged = new Map(reads.flatMap((read) => {
    const judge = rows.findLast(({ n, kind, fields }) =>
      n < read.n && kind === 'judge' && fields.item === read.fields.item);

    return judge === undefined ? [] : [[judge.fields.item, judge] as const];
  }));
  const waiting = [...judged.values()].filter((judge) => !hasVerdict(rows, judge));

  return waiting.length > 0 ? waiting : [...judged.values()];
}

// Whether a verdict on this very diff followed its judge row; one on an older
// diff of the item answers nothing.
function hasVerdict(rows: readonly StoredRow[], { n: judgedAt, fields }: StoredRow): boolean {
  return rows.some((row) => row.n > judgedAt && row.kind === 'verdict'
    && row.fields.item === fields.item && row.fields.hash === fields.hash);
}

interface Stop {
  readonly sessionId: string;
  readonly agentId: string;
  readonly message: string;
}

function parseStop(stdinText: string): Stop | undefined {
  let payload: unknown;

  try {
    payload = JSON.parse(stdinText);
  } catch {
    return undefined;
  }

  if (!isRecord(payload)) {
    return undefined;
  }

  const {
    session_id: sessionId,
    agent_id: agentId,
    last_assistant_message: message,
  } = payload;

  return isSafeId(sessionId) && typeof agentId === 'string' && typeof message === 'string'
    ? { sessionId, agentId, message }
    : undefined;
}

// The verdict the diff reviewer puts first on the second non-empty
// line, the line after its status word: its first word, read past markdown
// marks and a trailing period, such as "**APPROVE.**" or "REWORK:".
function getVerdict(message: string): VerdictRow['verdict'] | undefined {
  const lines = message.split('\n').map((line) => line.trim()).filter((line) => line !== '');
  const word = stripMarks(lines[1]?.split(/\s+/u)[0] ?? '');

  return word === 'APPROVE' || word === 'REWORK' ? word : undefined;
}

// A copy of stripMarks in report/read-rows.ts, kept apart until a third use.
function stripMarks(word: string): string {
  return word.replace(/^\P{L}+|\P{L}+$/gu, '');
}

function none(why: string): RecordedVerdict {
  return { kind: 'none', why };
}
