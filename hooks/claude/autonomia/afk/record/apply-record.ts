import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { classifyDecisions } from '../../decisions/search/classify-decisions.ts';
import { formatSearch } from '../../decisions/search/format-search.ts';
import { searchDecisions } from '../../decisions/search/search-decisions.ts';
import type { DecisionRecordRow } from '../../../../shared/decisions/decision-row-kinds.ts';
import { NO_CONFIG_DIRECTORY } from '../../../shared/decisions/store/get-record-directory.ts';
import { readDecisionRows } from '../../../../shared/decisions/read-decision-rows.ts';
import { toAgentType } from '../../../shared/to-agent-type.ts';
import {
  getGoalsRefusal,
  getListRefusal,
  getRevisionReasons,
} from '../finish/get-form-refusal.ts';
import { getBoundPlan } from '../finish/read-plan-criteria.ts';
import { readHandoverCommit } from '../landing/get-handover-commit.ts';
import { getRunBranch, type RunBranch } from '../landing/get-run-branch.ts';
import { readFinishResults } from '../report/read-finish-files.ts';
import {
  DONE_OUTCOMES,
  type FinishList,
  isAfterCheck,
  type ItemResult,
} from '../../../../shared/afk/finish-limits.ts';
import { getHoldRefusal } from '../state/get-hold-refusal.ts';
import { RUN_FILES } from '../../../../shared/afk/get-run-directory.ts';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';
import { type AppendRow, appendRunRow, writeRunRows } from './append-run-row.ts';
import { getRunDiff } from './get-judge-diff.ts';
import { hashText } from '../../../../shared/files/hash-text.ts';
import type { RecordRequest } from './parse-record-args.ts';
import {
  parseFinishList,
  readFinishList,
} from '../../../shared/afk/record/read-finish-list.ts';
import { readRunRows, type StoredRow } from '../../../shared/afk/record/read-run-rows.ts';
import { type ModelRowWrite, recordModelRow } from './record-model-row.ts';
import { getListDiff } from './judge/get-list-diff.ts';
import { getChangedItems } from './judge/get-changed-items.ts';
import { getListRevision, judgeIds } from './judge/judge-ids.ts';
import {
  type ClaudeRunner,
  readWeeklyLimit,
  runClaude,
} from '../limit/read-weekly-limit.ts';

export type Recorded =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

// A run whose state names no decision record directory: one started before
// the run state held it, or whose prompt hook found no absolute configuration
// directory.
const NO_RECORD_DIRECTORY = 'the run state names no decision record directory, since the run was '
  + `started by an older version or while ${ NO_CONFIG_DIRECTORY }`;
const WITHOUT_PRECEDENTS = 'decide without precedents';
const NO_GOAL = 'finish.json names no goal; write the goals of the handover into "goals" first';
// The acceptance criteria of the start check R0 and of a revision review.
const START_CRITERION = 'Every goal in the goals of finish.json is reached when every item '
  + 'passes; REWORK names each goal that a list where every item passes can leave unreached, '
  + 'with that counter example.';
const REVISION_CRITERION = 'After this revision every goal in the goals of finish.json is still '
  + 'reached when every item passes; REWORK names each goal that a removed or changed item or '
  + 'fence lets the list pass without, with that counter example.';

type RecordRead =
  | { readonly kind: 'read'; readonly rows: readonly DecisionRecordRow[] }
  | { readonly kind: 'unread'; readonly cause: string };

// Writes the request's row to the run's record.jsonl at the ISO time and
// returns the line the main agent reads, or why nothing was written; a search
// writes nothing and returns the rows it found.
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
    case 'ask':
      return ask(state, request, time);
    case 'search':
      return search(state, request);
    case 'limit':
      return recordLimit(state, runClaude, time);
    case 'direction':
      return direction(state, request, time);
  }
}

// Writes the decision row, then the person's decision record row of it. When
// that second write fails, the decision row stays, since the report lists it
// from the run's record, and the failure names it and the cause.
function decide(
  state: RunState,
  request: Extract<RecordRequest, { kind: 'decide' }>,
  time: string,
): Recorded {
  const { runDirectory, recordDirectory } = state;
  const { question } = request;
  const questionRow = question === undefined
    ? undefined
    : readRunRows(runDirectory).find((stored) => stored.n === question);

  if (question !== undefined && questionRow?.kind !== 'question') {
    return fail(`row ${ String(question) } is not a question row; name the question's row`);
  }

  const precedentRefusal = request.source === 'precedent'
    ? getPrecedentRefusal(recordDirectory, request.precedents)
    : undefined;

  if (precedentRefusal !== undefined) {
    return fail(precedentRefusal);
  }

  const n = appendRunRow(runDirectory, { ...request, kind: 'decision' }, time);
  const questionText = questionRow?.fields.text;
  const written: ModelRowWrite = recordDirectory === undefined
    ? { kind: 'failure', cause: NO_RECORD_DIRECTORY }
    : recordModelRow(
      { ...state, recordDirectory },
      { ...request, kind: 'decision', n, time },
      typeof questionText === 'string' ? questionText : undefined,
    );

  return written.kind === 'written'
    ? {
      kind: 'text',
      text: `recorded decision row ${ String(n) } and row ${ written.id } of the person's `
        + 'decision record\n',
    }
    : fail(`recorded decision row ${ String(n) } in the run's record alone, not in the person's `
      + `decision record: ${ written.cause }; the report lists the decision, go on`);
}

// Why the ids cannot stand as precedents, or undefined when the search of the
// person's decision record can show every one of them (classifyDecisions).
function getPrecedentRefusal(
  recordDirectory: string | undefined,
  precedents: readonly string[],
): string | undefined {
  const read = readRecord(recordDirectory);

  if (read.kind === 'unread') {
    return read.cause;
  }

  const shown = new Set(classifyDecisions(read.rows).map(({ row }) => row.id));
  const unshown = precedents.filter((id) => !shown.has(id));

  return unshown.length === 0
    ? undefined
    : `the search of the decision record shows no row ${ unshown.join(', ') }; give as `
      + 'precedents only ids that record search printed';
}

// An item is held only on a row the finish check counts (getHoldRefusal).
// Whether the guard keeps its check from running is the item's last outcome
// in finish-results.json, which the finish check alone asks the guard for.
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

  const listed = finish.list.items.find((candidate) => candidate.id === item);

  if (listed === undefined) {
    return fail(`${ item } is not an item of finish.json`);
  }

  // A held item was guarded when the finish check held it, and an asked one
  // is judged by the outcome of its check the ask hides. An item with no
  // outcome yet, or an asked one whose result kept no such outcome, is judged
  // on its row first, and the next finish check decides it.
  const rows = readRunRows(runDirectory);
  const result = readLastResults(runDirectory, rows).get(item);
  const outcome = result?.askedFrom ?? result?.outcome;
  const isGuarded = outcome === undefined || outcome === 'guarded' || outcome === 'held'
    || outcome === 'asked';
  const refusal = getHoldRefusal({ item: listed, isGuarded }, row, rows);

  if (refusal !== undefined) {
    return fail(refusal);
  }

  if (outcome === undefined) {
    return fail(`${ item } has no outcome of its current check yet; run the finish check first, `
      + 'then hold it');
  }

  const n = appendRunRow(runDirectory, { kind: 'hold', item, row }, time);

  return {
    kind: 'text',
    text: `recorded hold row ${ String(n) }: ${ item } on row ${ String(row) }\n`,
  };
}

// Appends a revision row with the hash and the text of finish.json as it
// stands, so a later revision can be compared with it. A list that
// getListRefusal refuses, read with the reasons of the earlier revisions and
// this one's, or that getGoalsRefusal refuses, records nothing: the finish
// check would refuse it for the same cause, and the refusal comes here, while
// the list is being written. A revision of a list with goals that removes or
// changes an item or a fence, or that follows a REWORK of a review of the
// list, gets its review R<k> at once, k its number from revision 0. The
// record is read, the review chosen and both rows appended under one lock,
// so that two revisions written at once never take one R<k>.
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

  const plan = getBoundPlan(state, finish.list);

  return writeRunRows(runDirectory, (append, rows) => {
    const reasons = [...getRevisionReasons(rows), request.reason];
    const cause = getListRefusal(finish.list, reasons, plan)
      ?? getGoalsRefusal(finish.list, rows);

    if (cause !== undefined) {
      return fail(cause);
    }

    const hash = hashText(finish.text);
    const n = append({ kind: 'revision', hash, reason: request.reason, list: finish.text }, time);
    const recorded = `recorded revision row ${ String(n) } of finish.json ${ hash }`;
    const review = getRevisionReview(rows, finish);

    if (review === undefined) {
      return { kind: 'text', text: `${ recorded }\n` };
    }

    const { id, from, why } = review;
    const lists = { id, from, to: finish.text };
    const { path } = writeListReview(runDirectory, lists, { append, time });

    return {
      kind: 'text',
      text: `${ recorded }; ${ why }: launch ${ toAgentType('diff-reviewer') } now, in the `
        + `background, with the description "[standard] judge ${ id }", the diff file ${ path } `
        + `and the acceptance criterion: ${ REVISION_CRITERION }\n`,
    };
  });
}

// The review R<k> a revision of the list as read asks, given the rows before
// it: its id, the text of the previous revision and why it is asked; none
// for revision 0, a list that names no goal, a previous revision an older
// version recorded without its text, or a revision that removes and changes
// nothing while the last verdict on a review of the list is not REWORK.
function getRevisionReview(
  rows: readonly StoredRow[],
  finish: { readonly list: FinishList; readonly text: string },
): { readonly id: string; readonly from: string; readonly why: string } | undefined {
  const revisions = rows.filter(({ kind }) => kind === 'revision');
  const from = revisions.at(-1)?.fields.list;

  if (typeof from !== 'string' || (finish.list.goals ?? []).length === 0) {
    return undefined;
  }

  const changed = getChangedItems(from, finish.text);
  const names = changed === undefined
    ? []
    : [...changed.items, ...changed.fences.map((text) => `the fence "${ text }"`)];
  const verdict = rows.findLast(({ kind, fields }) => kind === 'verdict'
    && typeof fields.item === 'string' && judgeIds.list.test(fields.item));
  const id = `R${ String(revisions.length) }`;

  if (names.length > 0) {
    return { id, from, why: `it removes or changes ${ names.join(', ') }` };
  }

  return verdict?.fields.verdict === 'REWORK'
    ? { id, from, why: 'it follows a REWORK' }
    : undefined;
}

// Judges a review item of finish.json, F<n>, or the finish list, R<n>.
function judge(
  state: RunState,
  request: Extract<RecordRequest, { kind: 'judge' }>,
  time: string,
): Recorded {
  const { item } = request;
  const revision = getListRevision(item);

  return revision === undefined
    ? judgeItem(state, item, time)
    : judgeList(state.runDirectory, revision, time);
}

// Writes judge/<item>.diff, the diff of the item on the run's branch
// (getRunBranch, with the bound plan), and a judge row with its hash, and
// prints the launch that judges it. An empty diff gives the judge nothing to
// see, and a named branch the repository does not hold gives none, so
// either records nothing. A bound plan.md that cannot be read throws.
function judgeItem(state: RunState, item: string, time: string): Recorded {
  const { runDirectory } = state;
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

  const branch = getRunBranch(
    { state, list: finish.list, plan: getBoundPlan(state, finish.list) },
    () => readHandoverCommit(runDirectory),
  );

  if (branch.kind === 'missing') {
    return fail(`finish.json names the branch ${ branch.name }, which the repository does not `
      + 'hold; open it, or name the branch the work lands on as "branch", and revise '
      + 'finish.json');
  }

  const diff = getRunDiff(state, branch, listed.check.paths);

  if (diff === '') {
    return fail(getEmptyDiffReason(state, item, branch));
  }

  const directory = join(runDirectory, RUN_FILES.judge);
  const path = join(directory, `${ item }.diff`);
  const hash = hashText(diff);

  mkdirSync(directory, { recursive: true });
  writeFileSync(path, diff);
  const n = appendRunRow(runDirectory, { kind: 'judge', item, diff: path, hash }, time);

  return {
    kind: 'text',
    text: `recorded judge row ${ String(n) }; launch ${ toAgentType('diff-reviewer') } with the `
      + `description "[standard] judge ${ item }", the diff file ${ path } and the `
      + `acceptance criterion: ${ listed.text }\n`,
  };
}

// Writes judge/R<revision>.diff and its judge row, and prints the launch that
// judges it. R0, the start check, judges revision 0's text once revision 0
// exists, and finish.json as it stands before, from nothing, and its row
// keeps the text it judges, since no revision may hold it yet. R<k> judges
// revision k against revision k-1. A list that names no goal gives the
// reviewer nothing to judge against, so it records nothing.
function judgeList(runDirectory: string, revision: number, time: string): Recorded {
  const finish = readFinishList(runDirectory);

  if (finish.kind === 'failure') {
    return fail(finish.reason);
  }

  const revisions = readRunRows(runDirectory).filter(({ kind }) => kind === 'revision');
  const lists = getJudgedLists(finish.text, revisions, revision);

  if (typeof lists === 'string') {
    return fail(lists);
  }

  if (!hasGoals(lists.to)) {
    return fail(NO_GOAL);
  }

  const id = `R${ String(revision) }`;
  const append: AppendRow = (row, at) => appendRunRow(runDirectory, row, at);
  const { n, path } = writeListReview(runDirectory, { id, ...lists }, { append, time });
  const criterion = revision === 0 ? START_CRITERION : REVISION_CRITERION;

  return {
    kind: 'text',
    text: `recorded judge row ${ String(n) }; launch ${ toAgentType('diff-reviewer') } with the `
      + `description "[standard] judge ${ id }", the diff file ${ path } and the acceptance `
      + `criterion: ${ criterion }\n`,
  };
}

// The texts of finish.json a review of the revision compares, or why it
// has none: a revision record revise has not written, or one whose text, or
// its previous revision's, an older version did not keep. A revision 0
// without its text gives way to finish.json as it stands.
function getJudgedLists(
  text: string,
  revisions: readonly StoredRow[],
  revision: number,
): { readonly from: string | undefined; readonly to: string } | string {
  const toList = (row: StoredRow | undefined): string | undefined =>
    typeof row?.fields.list === 'string' ? row.fields.list : undefined;

  if (revision === 0) {
    return { from: undefined, to: toList(revisions[0]) ?? text };
  }

  const shown = String(revision);
  const from = toList(revisions[revision - 1]);
  const to = toList(revisions[revision]);

  if (revisions[revision] === undefined) {
    return `record.jsonl holds no revision ${ shown } of finish.json; judge R${ shown } once `
      + 'record revise has recorded it';
  }

  return from === undefined || to === undefined
    ? `revision ${ shown } of finish.json or the revision before it keeps no text of the list, `
      + `since an older version recorded it, so R${ shown } has nothing to compare; judge a `
      + 'later revision'
    : { from, to };
}

function hasGoals(text: string): boolean {
  const list = parseFinishList(text);

  return typeof list !== 'string' && (list.goals ?? []).length > 0;
}

// Writes judge/<id>.diff, the diff of finish.json between the two texts, and
// appends a judge row with the hash of the text judged; a row that judges a
// text from nothing, the start check's, keeps that text too.
function writeListReview(
  runDirectory: string,
  review: { readonly id: string; readonly from: string | undefined; readonly to: string },
  { append, time }: { readonly append: AppendRow; readonly time: string },
): { readonly n: number; readonly path: string } {
  const { id, from, to } = review;
  const directory = join(runDirectory, RUN_FILES.judge);
  const path = join(directory, `${ id }.diff`);
  const row = { kind: 'judge', item: id, diff: path, hash: hashText(to) } as const;

  mkdirSync(directory, { recursive: true });
  writeFileSync(path, getListDiff(from, to));
  const n = append(from === undefined ? { ...row, list: to } : row, time);

  return { n, path };
}

// Writes the start limit row: the account's weekly limit as claude -p /usage
// prints it through the runner, or why it is not read, which the row keeps
// in its place. A test passes its own runner, so that no test starts claude.
export function recordLimit(state: RunState, runner: ClaudeRunner, time: string): Recorded {
  const reading = readWeeklyLimit(state, runner);
  const phase = 'start';
  const n = appendRunRow(
    state.runDirectory,
    reading.kind === 'read'
      ? { kind: 'limit', phase, lines: reading.lines }
      : { kind: 'limit', phase, cause: reading.cause },
    time,
  );
  const shown = reading.kind === 'read'
    ? reading.lines.join('; ')
    : `not read, ${ reading.cause }`;

  return { kind: 'text', text: `recorded limit row ${ String(n) }: ${ shown }\n` };
}

// Writes the main agent's direction row. After its first, a row names with
// --previous whether the change the last one promised happened. The last row
// is found and the new one appended under one lock, so that two rows written
// at once cannot both go without --previous.
function direction(
  state: RunState,
  request: Extract<RecordRequest, { kind: 'direction' }>,
  time: string,
): Recorded {
  return writeRunRows(state.runDirectory, (append, rows) => {
    const last = rows.findLast(({ kind }) => kind === 'direction');

    if (last !== undefined && request.previous === undefined) {
      return fail('name with --previous whether the change your last direction row promised '
        + `happened: ${ String(last.fields.next) }`);
    }

    return { kind: 'text', text: `recorded direction row ${ String(append(request, time)) }\n` };
  });
}

// Writes one ask row for its items, when each is an item of finish.json with
// an outcome of its current check that neither passes nor is held. A review
// item and an item a live ask already holds are asked as any other.
function ask(
  state: RunState,
  request: Extract<RecordRequest, { kind: 'ask' }>,
  time: string,
): Recorded {
  const { runDirectory } = state;
  const finish = readFinishList(runDirectory);

  if (finish.kind === 'failure') {
    return fail(finish.reason);
  }

  const listed = new Set(finish.list.items.map(({ id }) => id));
  const results = readLastResults(runDirectory, readRunRows(runDirectory));
  const refusal = getAskRefusal(request.items, listed, results);

  if (refusal !== undefined) {
    return fail(refusal);
  }

  const n = appendRunRow(runDirectory, request, time);

  return {
    kind: 'text',
    text: `recorded ask row ${ String(n) } on ${ request.items.join(', ') }; while every item `
      + 'that does not pass is asked or held, your stop passes and the run waits: end your turn '
      + 'with a message that names each question\n',
  };
}

// Each group of the items an ask cannot hold, with what to do, or undefined
// when it can hold them all.
function getAskRefusal(
  items: readonly string[],
  listed: ReadonlySet<string>,
  results: ReadonlyMap<string, ItemResult>,
): string | undefined {
  const isDone = (item: string): boolean => {
    const outcome = results.get(item)?.outcome;

    return outcome !== undefined && DONE_OUTCOMES.has(outcome);
  };
  const groups = [
    {
      cause: 'items not in finish.json',
      refused: items.filter((item) => !listed.has(item)),
      remedy: 'ask on items of finish.json',
    },
    {
      cause: 'items with no outcome of their current check yet',
      refused: items.filter((item) => listed.has(item) && !results.has(item)),
      remedy: 'run the finish check first, then ask',
    },
    {
      cause: 'items that pass or are held',
      refused: items.filter((item) => listed.has(item) && isDone(item)),
      remedy: 'ask only on items that neither pass nor are held',
    },
  ];
  const refusals = groups
    .filter(({ refused }) => refused.length > 0)
    .map(({ cause, refused, remedy }) => `${ cause }: ${ refused.join(', ') }; ${ remedy }`);

  return refusals.length === 0 ? undefined : refusals.join('; ');
}

// Why the diff of the item on the run's branch, empty, gives the judge
// nothing: the work root's paths did not change, or the named branch's.
function getEmptyDiffReason(
  state: RunState,
  item: string,
  branch: Exclude<RunBranch, { readonly kind: 'missing' }>,
): string {
  if (branch.kind === 'elsewhere') {
    const { name, place } = branch;
    const where = place.kind === 'worktree' ? `in ${ place.path }` : 'at its tip';

    return `the diff of ${ item } is empty: its paths did not change on ${ name } ${ where } `
      + 'since the handover; name the branch the work lands on as "branch" in finish.json or '
      + 'revise finish.json';
  }

  const { projectRoot, workRoot } = state;
  const outside = workRoot === projectRoot ? 'the main checkout' : 'that work tree';

  return `the diff of ${ item } is empty: its paths did not change in ${ workRoot } since the `
    + `restore point; the work is likely outside ${ outside }, such as on a branch in another `
    + 'worktree; name that branch as "branch" in finish.json, bring the work into '
    + `${ workRoot }, or revise finish.json`;
}

// The rows of the person's decision record that match a group of words, in
// the search's order for the run's project.
function search(
  state: RunState,
  request: Extract<RecordRequest, { kind: 'search' }>,
): Recorded {
  const { recordDirectory, projectRoot } = state;
  const read = readRecord(recordDirectory);

  if (read.kind === 'unread') {
    return fail(read.cause);
  }

  const found = searchDecisions(read.rows, request.groups, projectRoot);

  return { kind: 'text', text: formatSearch(found, projectRoot) };
}

// The rows of the person's decision record, or why there are none to read.
// A record the run cannot read is the person's file, not a defect of this
// program, so its cause sends the main agent on to decide without precedents.
function readRecord(recordDirectory: string | undefined): RecordRead {
  if (recordDirectory === undefined) {
    return { kind: 'unread', cause: `${ NO_RECORD_DIRECTORY }; ${ WITHOUT_PRECEDENTS }` };
  }

  try {
    return { kind: 'read', rows: readDecisionRows(recordDirectory).rows };
  } catch (error) {
    return {
      kind: 'unread',
      cause: `cannot read the decision record in ${ recordDirectory }: `
        + `${ getFirstLine(error) }; ${ WITHOUT_PRECEDENTS }`,
    };
  }
}

function fail(detail: string): Recorded {
  return { kind: 'failure', detail };
}

// Each item's result in the run's last finish check by its id; none when
// there is no check, or when finish.json was revised after it, whose results
// then belong to an earlier list.
function readLastResults(
  runDirectory: string,
  rows: readonly StoredRow[],
): ReadonlyMap<string, ItemResult> {
  const results = readFinishResults(runDirectory);

  if (results.kind !== 'read') {
    return new Map();
  }

  const { items } = results.value;
  const revision = rows.findLast(({ kind }) => kind === 'revision');

  return revision !== undefined
    && isAfterCheck(results.value, { n: revision.n, time: revision.fields.time })
    ? new Map()
    : new Map(items.map((result) => [result.id, result]));
}
