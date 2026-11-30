import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUN_FILES } from '../state/get-run-directory.ts';
import type { RunState } from '../state/read-run-state.ts';
import { appendRunRow } from './append-run-row.ts';
import { getJudgeDiff } from './get-judge-diff.ts';
import { hashText } from './hash-text.ts';
import type { RecordRequest } from './parse-record-args.ts';
import { readFinishList } from './read-finish-list.ts';
import { readRunRows } from './read-run-rows.ts';

export type Recorded =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

// The causes of a refusal an item may be held on; the others, critical-path,
// not-literal and extract-target, name a retry with a narrower path, literal
// paths or another target.
const HOLD_CAUSES: readonly unknown[] = ['size'];

// Writes the request's row to the run's record.jsonl at the ISO time and
// returns the line the main agent reads, or why nothing was written.
export function applyRecord(state: RunState, request: RecordRequest, time: string): Recorded {
  switch (request.kind) {
    case 'decide':
      return decide(state, request, time);
    case 'hold':
      return hold(state, request, time);
    case 'revise':
      return revise(state, request, time);
    case 'judge':
      return judge(state, request, time);
  }
}

function decide(
  state: RunState,
  request: Extract<RecordRequest, { kind: 'decide' }>,
  time: string,
): Recorded {
  const { runDirectory } = state;
  const { question } = request;

  if (question !== undefined) {
    const row = readRunRows(runDirectory).find((stored) => stored.n === question);

    if (row?.kind !== 'question') {
      return fail(`row ${ String(question) } is not a question row; name the question's row`);
    }
  }

  const n = appendRunRow(runDirectory, { ...request, kind: 'decision' }, time);

  return { kind: 'text', text: `recorded decision row ${ String(n) }\n` };
}

// An item is held only on a guard row: a skip, or a refusal whose cause
// names no retry (size).
function hold(
  state: RunState,
  request: Extract<RecordRequest, { kind: 'hold' }>,
  time: string,
): Recorded {
  const { runDirectory } = state;
  const { item, row } = request;
  const finish = readFinishList(runDirectory);

  if (finish.kind === 'failure') {
    return fail(finish.reason);
  }

  if (!finish.list.items.some((listed) => listed.id === item)) {
    return fail(`${ item } is not an item of finish.json`);
  }

  const stored = readRunRows(runDirectory).find((candidate) => candidate.n === row);
  const named = `row ${ String(row) }`;

  if (stored === undefined) {
    return fail(`${ named } does not exist; hold an item only on a guard's skip or refuse row`);
  }

  if (stored.kind === 'refuse' && !HOLD_CAUSES.includes(stored.fields.cause)) {
    return fail(`${ named } is a refusal whose reason names a retry; retry the step as it says`);
  }

  if (stored.kind !== 'skip' && stored.kind !== 'refuse') {
    return fail(`${ named } is a ${ stored.kind } row; hold an item only on a skip or refuse row`);
  }

  const n = appendRunRow(runDirectory, { kind: 'hold', item, row }, time);

  return { kind: 'text', text: `recorded hold row ${ String(n) }: ${ item } on ${ named }\n` };
}

function revise(
  state: RunState,
  request: Extract<RecordRequest, { kind: 'revise' }>,
  time: string,
): Recorded {
  const { runDirectory } = state;
  const finish = readFinishList(runDirectory);

  if (finish.kind === 'failure') {
    return fail(finish.reason);
  }

  const hash = hashText(finish.text);
  const n = appendRunRow(runDirectory, { kind: 'revision', hash, reason: request.reason }, time);

  return { kind: 'text', text: `recorded revision row ${ String(n) } of finish.json ${ hash }\n` };
}

// Writes judge/<item>.diff and a judge row with its hash, and prints the
// launch that judges it.
function judge(
  state: RunState,
  request: Extract<RecordRequest, { kind: 'judge' }>,
  time: string,
): Recorded {
  const { runDirectory, projectRoot, runId } = state;
  const { item } = request;
  const finish = readFinishList(runDirectory);

  if (finish.kind === 'failure') {
    return fail(finish.reason);
  }

  const listed = finish.list.items.find((candidate) => candidate.id === item);

  if (listed?.check.kind !== 'review') {
    return fail(`${ item } is not a review item of finish.json`);
  }

  if (listed.check.paths.length === 0) {
    return fail(`${ item } names no paths to judge; revise finish.json`);
  }

  const diff = getJudgeDiff(projectRoot, runId, listed.check.paths);
  const directory = join(runDirectory, RUN_FILES.judge);
  const path = join(directory, `${ item }.diff`);
  const hash = hashText(diff);

  mkdirSync(directory, { recursive: true });
  writeFileSync(path, diff);
  const n = appendRunRow(runDirectory, { kind: 'judge', item, diff: path, hash }, time);

  return {
    kind: 'text',
    text: `recorded judge row ${ String(n) }; launch delegator:diff-reviewer with the `
      + `description "[standard] judge ${ item }", the diff file ${ path } and the `
      + `acceptance criterion: ${ listed.text }\n`,
  };
}

function fail(detail: string): Recorded {
  return { kind: 'failure', detail };
}
