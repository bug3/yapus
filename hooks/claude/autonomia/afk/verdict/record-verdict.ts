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
// session's active run: the item getReading finds among the diffs it read, the
// hash of the last judge row of that item before the reviewer read the diff,
// and the verdict on the line after the status word. A return without a verdict
// line, or of a reviewer that read no item's diff, records nothing.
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
  const judged = getReading(readRunRows(runDirectory), stop.agentId);
  const { item, hash } = judged?.fields ?? {};

  if (typeof item !== 'string' || typeof hash !== 'string') {
    return none(`agent ${ stop.agentId } read no judge diff of the run`);
  }

  const { agentId } = stop;
  const n = appendRunRow(
    runDirectory,
    { kind: 'verdict', item, verdict, hash, agentId },
    input.time,
  );

  return { kind: 'recorded', n };
}

// The judge row of the diff the agent's return is about. A reviewer can open
// another item's diff to compare, so of the diffs it read since its last
// verdict one that waits for a verdict counts before one that has its own, and
// of several the first it opened: an item it never judged must get no APPROVE.
// A diff judged only after that reading was sent to it later, and counts in
// its place. A return with no reading since the last verdict repeats it.
function getReading(rows: readonly StoredRow[], agentId: string): StoredRow | undefined {
  const ofAgent = rows.filter(({ fields }) => fields.agentId === agentId);
  const reads = ofAgent.filter(({ kind }) => kind === 'judge-agent');
  const last = ofAgent.findLast(({ kind }) => kind === 'verdict');
  const since = reads.filter(({ n }) => last === undefined || n > last.n);
  const own = since.length > 0 ? since
    : reads.filter(({ fields }) => fields.item === last?.fields.item);
  const readings = own.flatMap((read) => {
    const judged = rows.findLast(({ n, kind, fields }) =>
      n < read.n && kind === 'judge' && fields.item === read.fields.item);

    return judged === undefined ? [] : [{ read, judged }];
  });
  const waiting = readings.filter(({ judged }) => !hasVerdict(rows, judged));
  const [first, ...others] = waiting.length > 0 ? waiting : readings;

  return others.reduce((chosen, next) =>
    chosen !== undefined && next.judged.n > chosen.read.n ? next : chosen, first)?.judged;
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
