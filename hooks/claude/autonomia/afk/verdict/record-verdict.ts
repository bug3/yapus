import { isRecord } from '../../../../shared/is-record.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import { appendRunRow } from '../record/append-run-row.ts';
import { readRunRows } from '../../../shared/afk/record/read-run-rows.ts';
import { readRunState } from '../../../shared/afk/state/read-run-state.ts';
import type { VerdictRow } from '../state/run-row-kinds.ts';
import { NO_STATE_DIRECTORY } from '../../../../shared/state/resolve-state-directory.ts';
import { getTaskItems } from './get-task-items.ts';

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
// session's active run: the item whose diff its task names, since a reviewer can
// open another's to compare, or the only one it read when the task is not known;
// the hash of the last judge row of that item before the reviewer read the diff;
// and the verdict on the line after the status word. A return without a verdict
// line, on a task of several diffs, or of a reviewer that did not read the diff,
// records nothing.
export function recordVerdict(input: Input): RecordedVerdict {
  const stop = parseStop(input.stdinText);

  if (stop === undefined) {
    return none('stdin is not a subagent stop with session_id, agent_id and its return');
  }

  if (input.dataDir === undefined || input.dataDir === '') {
    return none(NO_STATE_DIRECTORY);
  }

  const runRead = readRunState(input.dataDir, stop.sessionId);

  if (runRead.kind !== 'run' || runRead.state.endedAt !== undefined) {
    return none('the session has no active afk run');
  }

  const verdict = getVerdict(stop.message);

  if (verdict === undefined) {
    return none('the return has no APPROVE or REWORK on the line after its status word');
  }

  const { runDirectory } = runRead.state;
  const rows = readRunRows(runDirectory);
  const items = getTaskItems(stop.transcriptPath, rows);

  if (items.length > 1) {
    return none(`the task of agent ${ stop.agentId } names the diffs of ${ items.join(', ') }, `
      + 'and one return holds one verdict');
  }

  const [named] = items;
  const readings = rows.filter((row) => row.kind === 'judge-agent'
    && row.fields.agentId === stop.agentId
    && (named === undefined || row.fields.item === named));
  const read = new Set(readings.map(({ fields }) => fields.item));

  if (read.size > 1) {
    return none(`agent ${ stop.agentId } read the diffs of ${ [...read].join(', ') }, and no `
      + 'task of it names one');
  }

  const reader = readings.at(-1);
  const item = reader?.fields.item;
  const judged = reader === undefined
    ? undefined
    : rows.findLast((row) => row.n < reader.n && row.kind === 'judge' && row.fields.item === item);
  const hash = judged?.fields.hash;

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

interface Stop {
  readonly sessionId: string;
  readonly agentId: string;
  readonly message: string;
  readonly transcriptPath: string | undefined;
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
    agent_transcript_path: path,
  } = payload;
  const transcriptPath = typeof path === 'string' ? path : undefined;

  return isSafeId(sessionId) && typeof agentId === 'string' && typeof message === 'string'
    ? { sessionId, agentId, message, transcriptPath }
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
