import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { appendDecisionRow } from '../../../../shared/decisions/append-decision-row.ts';
import type {
  DecisionRecordRow,
  LessonHome,
  NewDecisionRecordRow,
} from '../../../../shared/decisions/decision-row-kinds.ts';
import { isLeft } from '../../../../shared/decisions/is-left.ts';
import { getMemoryDirectory } from '../../../../shared/memory/get-memory-directory.ts';
import { isFile } from '../../../../shared/memory/is-file.ts';
import { prepareMemoryDirectory } from '../../../../shared/memory/prepare-memory-directory.ts';
import { readFrontmatter } from '../../../../shared/memory/read-frontmatter.ts';
import {
  getRulesDirectories,
  type RulesDirectories,
} from '../../../shared/decisions/store/get-rules-directories.ts';
import { readSorting, type Sorting } from '../../memory/sorting/read-sorting.ts';
import { getListCuts } from '../../memory/start/get-list-cuts.ts';
import { readDecisionRows } from '../../../../shared/decisions/read-decision-rows.ts';
import { findQuotedLine } from '../../../../shared/decisions/find-quoted-line.ts';
import { getHarnessDirectory } from '../../../../shared/sessions/get-session-path.ts';
import { findPathInWorktree } from './find-path-in-worktree.ts';
import { findBoxOk } from './find-box-ok.ts';
import { findRunDecision, type RunDecision } from './find-run-decision.ts';
import type { DecisionRequest } from '../../../../shared/decisions/parse-decision-args.ts';

const NO_ROW_NUMBER = 'record the answer with correct and no row number';
const NOTHING_TO_CONFIRM = 'so there is nothing to confirm';
const CANNOT_CONFIRM = 'so it cannot be confirmed';
const GO_ON = 'record nothing for this answer and go on';
const LESSON_ONLY = 'record a lesson only for a correction or a box answer that left your '
  + 'recommendation';
const SHOW_LINE = 'Show the person this line:';
const CUTS_LINE = 'After this save the list at the session\'s start would hold the lines below; '
  + 'merge or shorten rules until the lines this save caused are gone, and remove one only with '
  + 'the person\'s ok:';
const SORTING_COMMAND = '`sorting`';
const STEPS_LINE = 'The steps are under the first correction\'s output. Run '
  + `${ SORTING_COMMAND } to print them again.`;
const REINSTALL = 'reinstall the plugin';
// The description a memory file of a work item and of a rule starts with, as
// the memory start lists it.
const WORK_DESCRIPTION = '<what it holds and when to read it>';
const RULE_DESCRIPTION = 'When <situation>: <action>';
const DESCRIPTION = 'description';
const PARENT = '..';
// The ending of a memory file and the start of a name it skips, as
// read-entries.ts reads them.
const ENDING = '.md';
const HIDDEN = '.';

// Where the command writes and reads, every path filled in by the hook that
// named the command: the person's record directory, the plugin's data dir
// with the afk run index, the session and the directory it opened in.
export interface DecisionTarget {
  readonly recordDirectory: string;
  readonly dataDir: string;
  readonly sessionId: string;
  readonly projectRoot: string;
}

export type Applied =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

// The fields every row the command writes carries: the project, the session,
// the quote and the time of the line that holds it, or of the box row whose
// answer it is.
interface QuotedBase {
  readonly project: string;
  readonly session: string;
  readonly quote: string;
  readonly quoteTime: string;
}

interface Context {
  readonly target: DecisionTarget;
  readonly base: QuotedBase;
  readonly rows: readonly DecisionRecordRow[];
}

// The row to write and, for an answer to a run's decision row, the words
// naming that decision in the line that reports the write.
type NewRow =
  | { readonly kind: 'row'; readonly row: NewDecisionRecordRow; readonly answers?: string }
  | { readonly kind: 'failure'; readonly detail: string };

type ReadRecord =
  | { readonly kind: 'rows'; readonly rows: readonly DecisionRecordRow[] }
  | { readonly kind: 'failure'; readonly detail: string };

type QuotedRequest = Exclude<DecisionRequest, { kind: 'lesson' | 'sorting' }>;

type LessonRequest = Extract<DecisionRequest, { kind: 'lesson' }>;

interface Failure {
  readonly kind: 'failure';
  readonly detail: string;
}

// How a lesson of a home with a file is checked and shown: the directory it
// lies under and the line the person is shown. A file of the repository may
// lie at any depth. A memory file is one the memory start lists, as
// read-entries.ts and find-rules-directory.ts read it: a Markdown file
// directly in its directory, its name starting with no dot, neither it nor
// the directory a link, that starts with a description of the form.
type FileHome =
  | {
    readonly kind: 'repository';
    readonly directory: string;
    readonly report: (path: string) => string;
  }
  | {
    readonly kind: 'memory';
    readonly directory: string;
    readonly form: string;
    readonly report: (path: string, description: string) => string;
  };

// The line the person is shown of where the lesson went, none for nothing.
type Placed =
  | { readonly kind: 'placed'; readonly report: string | undefined; readonly path?: string }
  | Failure;

// Sorting returns the steps without reading or writing the record. Every
// other request writes one row at the ISO time and returns the lines the
// main agent reads, or why nothing was written. A lesson is checked as
// applyLesson describes. Other rows quote the prompt log and keep the line's
// time; an ok picked in a question box quotes the box row and keeps its
// time. An answer to a row must come after it. A run answer also reads the
// run index and record.jsonl. Each write names earlier corrections still
// without a lesson in this session. Only a correction with none pending
// reads the steps, before writing so a failed read leaves no row.
export function applyDecisionRequest(
  target: DecisionTarget,
  request: DecisionRequest,
  time: string,
): Applied {
  if (request.kind === 'sorting') {
    const sorting = readLessonSorting(target);

    return sorting.kind === 'failure' ? sorting : { kind: 'text', text: `${ sorting.text }\n` };
  }

  return request.kind === 'lesson'
    ? applyLesson(target, request, time)
    : applyQuoted(target, request, time);
}

function applyQuoted(target: DecisionTarget, request: QuotedRequest, time: string): Applied {
  const { recordDirectory, sessionId, projectRoot } = target;
  const read = readRecord(recordDirectory);

  if (read.kind === 'failure') {
    return read;
  }

  const said = request.kind === 'agree-box'
    ? findBoxOk(read.rows, sessionId, request.answer)
    : findQuotedLine(getHarnessDirectory(projectRoot, 'claude'), sessionId, request.quote);

  if (said.kind === 'failure') {
    return said;
  }

  const base = {
    project: projectRoot,
    session: sessionId,
    quote: request.kind === 'agree-box' ? request.answer : request.quote,
    quoteTime: said.time,
  };
  const built = getRow({ target, base, rows: read.rows }, request);

  if (built.kind === 'failure') {
    return built;
  }

  const { kind } = built.row;
  const unsorted = getUnsorted(read.rows, sessionId);
  const sorting = kind === 'correction' && unsorted.length === 0
    ? readLessonSorting(target)
    : undefined;

  if (sorting?.kind === 'failure') {
    return sorting;
  }

  let id: string;

  try {
    id = appendDecisionRow(recordDirectory, built.row, time);
  } catch (error) {
    return {
      kind: 'failure',
      detail: `cannot write the decision record: ${ getFirstLine(error) }`,
    };
  }

  const answers = built.answers === undefined ? '' : ` ${ built.answers }`;
  const lines = [
    `recorded ${ kind } row ${ id }${ answers }`,
    ...kind === 'correction' ? [getLessonLine(id), sorting?.text ?? STEPS_LINE] : [],
    ...getReminder(unsorted),
  ];

  return { kind: 'text', text: lines.map((line) => `${ line }\n`).join('') };
}

// The ids of the session's corrections with no lesson row. A box answer that
// left the recommendation is left out: nothing asks for its lesson.
function getUnsorted(rows: readonly DecisionRecordRow[], sessionId: string): readonly string[] {
  const sorted = new Set(rows.flatMap((row) => (row.kind === 'lesson' ? [row.lessonOf] : [])));

  return rows
    .filter((row) => row.origin !== 'codex' && row.session === sessionId && !sorted.has(row.id)
      && row.kind === 'correction')
    .map(({ id }) => id);
}

function getReminder(unsorted: readonly string[]): readonly string[] {
  return unsorted.length === 0 ? [] : [
    `Rows of this session with no lesson recorded: ${ unsorted.join(', ') }; run `
      + `${ SORTING_COMMAND } for the steps and record each with lesson <id>.`,
  ];
}

// The sorting text with the project's memory and the person's rules in its
// placeholders, or why the plugin's text cannot be read.
function readLessonSorting({ recordDirectory, projectRoot }: DecisionTarget): Sorting {
  const rules = getRulesDirectories(recordDirectory, projectRoot);
  const sorting = readSorting({
    memory: getMemoryDirectory(projectRoot),
    personRules: rules.person,
  });

  return sorting.kind === 'failure'
    ? { kind: 'failure', detail: `${ sorting.detail }; ${ REINSTALL }` }
    : sorting;
}

// The line that asks for the lesson of the correction row id by the sorting
// text printed under it.
function getLessonLine(id: string): string {
  return `Row ${ id } is a correction: find its lesson by the steps below, put it in its one `
    + `place, and record where with this command's \`lesson ${ id } --home `
    + 'nothing|check|repository|work|project|person --reason <why> [--path <file>]`: the homes '
    + 'of steps 1 to 5 in that order, work for a repository lesson kept as a work item, --path '
    + 'for every home but nothing.';
}

// Writes where the lesson of a correction, or of a box answer that left the
// recommendation, went: nowhere, or a file its home takes, as FileHome
// states. A lesson in the project's memory first gives the memory directory
// what it lacks, its ignore file among them, so the file stays out of git.
// Reads the person's record, the file and, for a rule, the rules the memory
// start lists; writes one row. Returns the lines the person is shown, then for
// a rule the findings the start would list after the save, then the reminder
// of the session's other rows with no lesson, or why nothing was written.
function applyLesson(target: DecisionTarget, request: LessonRequest, time: string): Applied {
  const { recordDirectory, sessionId, projectRoot } = target;
  const rules = getRulesDirectories(recordDirectory, projectRoot);
  const read = readRecord(recordDirectory);

  if (read.kind === 'failure') {
    return read;
  }

  const unfit = checkTaught(read.rows.find((row) => row.id === request.row), request.row);

  if (unfit !== undefined) {
    return unfit;
  }

  const unsorted = getUnsorted(read.rows, sessionId).filter((id) => id !== request.row);
  const placed = placeLesson(target, request);

  if (placed.kind === 'failure') {
    return placed;
  }

  const { home, reason } = request;
  const path = placed.path ?? request.path;
  let id: string;

  try {
    id = appendDecisionRow(recordDirectory, {
      project: projectRoot,
      session: sessionId,
      kind: 'lesson',
      lessonOf: request.row,
      home,
      ...(path === undefined ? {} : { path }),
      reason,
    }, time);
  } catch (error) {
    return {
      kind: 'failure',
      detail: `cannot write the decision record: ${ getFirstLine(error) }`,
    };
  }

  const lines = [
    `recorded lesson row ${ id } for row ${ request.row }`,
    ...placed.report === undefined ? [] : [SHOW_LINE, placed.report],
    ...getCutLines(home, projectRoot, rules),
    ...getReminder(unsorted),
  ];

  return { kind: 'text', text: lines.map((line) => `${ line }\n`).join('') };
}

// The findings the memory start would list after a rule of the project or
// of the person is saved, under the line asking to clear those the save
// caused; none for another home or where the start would list none.
function getCutLines(
  home: LessonHome,
  projectRoot: string,
  rules: RulesDirectories,
): readonly string[] {
  switch (home) {
    case 'nothing':
    case 'check':
    case 'repository':
    case 'work':
      return [];
    case 'project':
    case 'person':
      return leadCuts(getListCuts(projectRoot, rules.person));
  }
}

function leadCuts(cuts: readonly string[]): readonly string[] {
  return cuts.length === 0 ? [] : [CUTS_LINE, ...cuts];
}

// Why the row named by the id teaches no lesson, or undefined when it does.
function checkTaught(row: DecisionRecordRow | undefined, id: string): Failure | undefined {
  if (row === undefined) {
    return {
      kind: 'failure',
      detail: `the decision record holds no row ${ id }; give the id of a correction or of a box `
        + 'answer that left your recommendation',
    };
  }

  switch (row.kind) {
    case 'correction':
      return undefined;
    case 'box':
      return isLeft(row) ? undefined : {
        kind: 'failure',
        detail: `row ${ id } is a box answer that took your recommendation or had none to `
          + `leave; ${ LESSON_ONLY }`,
      };
    case 'typed':
    case 'confirmation':
    case 'model':
    case 'agreement':
    case 'lesson':
      return {
        kind: 'failure',
        detail: `row ${ id } is of kind ${ row.kind }, which teaches no lesson; ${ LESSON_ONLY }`,
      };
  }
}

// The line the person is shown of the lesson's file, or why the file is not
// one its home takes. A path is read from the project root. A file of the
// repository may lie in another of its worktrees, where a branch is built; its
// row then keeps the path it has from the project root once that has merged.
function placeLesson(target: DecisionTarget, request: LessonRequest): Placed {
  const { home, path } = request;

  if (home === 'nothing') {
    return path === undefined ? { kind: 'placed', report: undefined } : {
      kind: 'failure',
      detail: '--home nothing takes no --path; the reason says why the lesson goes nowhere',
    };
  }

  if (path === undefined) {
    return {
      kind: 'failure',
      detail: `--home ${ home } needs --path, the file the lesson went to`,
    };
  }

  const fileHome = getFileHome(home, target);
  const file = resolve(target.projectRoot, path);

  if (fileHome.kind === 'repository' && isFile(file)) {
    const landing = findPathInWorktree(realpathSync(file), realpathSync(target.projectRoot));

    if (landing !== undefined) {
      return { kind: 'placed', report: fileHome.report(landing), path: landing };
    }
  }

  if (!isUnder(file, fileHome.directory)) {
    return {
      kind: 'failure',
      detail: `${ path } is not under ${ fileHome.directory }${
        fileHome.kind === 'repository' ? ' or another worktree of its repository' : ''
      }, where a lesson of home ${ home } goes; give a path there`,
    };
  }

  if (fileHome.kind === 'memory' && !isListedName(file, fileHome.directory)) {
    return getUnlisted(path, fileHome.directory);
  }

  if (!isFile(file)) {
    return {
      kind: 'failure',
      detail: `${ path } is not a file; write the lesson there first, then record it`,
    };
  }

  return fileHome.kind === 'repository'
    ? { kind: 'placed', report: fileHome.report(path) }
    : placeMemoryFile(target.projectRoot, { file, path }, fileHome);
}

// The line of a memory file the start lists that starts with a description,
// or why it is not one; a file in the project's memory first gives that
// memory what it lacks.
function placeMemoryFile(
  projectRoot: string,
  lesson: { readonly file: string; readonly path: string },
  fileHome: Extract<FileHome, { kind: 'memory' }>,
): Placed {
  const { file, path } = lesson;

  if (lstatSync(file).isSymbolicLink() || lstatSync(fileHome.directory).isSymbolicLink()) {
    return getUnlisted(path, fileHome.directory);
  }

  let text: string;

  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    return {
      kind: 'failure',
      detail: `cannot read ${ path }: ${ getFirstLine(error) }; make the file readable, then run `
        + 'the command again',
    };
  }

  const description = readFrontmatter(text).fields.get(DESCRIPTION) ?? '';

  if (description === '') {
    return {
      kind: 'failure',
      detail: `${ path } holds no description line; start it with frontmatter description: `
        + `"${ fileHome.form }"`,
    };
  }

  if (isUnder(file, getMemoryDirectory(projectRoot))) {
    const prepared = prepareMemoryDirectory(projectRoot);

    if (prepared.kind === 'failure') {
      return prepared;
    }
  }

  return { kind: 'placed', report: fileHome.report(path, description) };
}

function getFileHome(home: Exclude<LessonHome, 'nothing'>, target: DecisionTarget): FileHome {
  const { recordDirectory, projectRoot } = target;
  const rules = getRulesDirectories(recordDirectory, projectRoot);

  switch (home) {
    case 'check':
      return {
        kind: 'repository',
        directory: projectRoot,
        report: (path) => `Lesson as a check: ${ path }`,
      };
    case 'repository':
      return {
        kind: 'repository',
        directory: projectRoot,
        report: (path) => `Lesson in the repository: ${ path }, its own commit in this work`,
      };
    case 'work':
      return {
        kind: 'memory',
        directory: join(getMemoryDirectory(projectRoot), 'work'),
        form: WORK_DESCRIPTION,
        report: (path) => `Lesson kept as work: ${ path }`,
      };
    case 'project':
      return {
        kind: 'memory',
        directory: rules.project,
        form: RULE_DESCRIPTION,
        report: (path, description) => `Lesson for this project: ${ description } (${ path })`,
      };
    case 'person':
      return {
        kind: 'memory',
        directory: rules.person,
        form: RULE_DESCRIPTION,
        report: (path, description) => `Lesson for every project: ${ description } (${ path })`,
      };
  }
}

// Whether the path lies below the directory, not at it.
function isUnder(path: string, directory: string): boolean {
  const fromDirectory = relative(directory, path);

  return fromDirectory !== '' && !isAbsolute(fromDirectory) && fromDirectory !== PARENT
    && !fromDirectory.startsWith(`${ PARENT }${ sep }`);
}

// Whether the path names a memory file directly in the directory.
function isListedName(path: string, directory: string): boolean {
  const name = basename(path);

  return dirname(path) === directory && name.endsWith(ENDING) && !name.startsWith(HIDDEN);
}

function getUnlisted(path: string, directory: string): Failure {
  return {
    kind: 'failure',
    detail: `${ path } is not a file the start list reads; give a Markdown file directly in `
      + `${ directory }, its name not starting with a dot`,
  };
}

function getRow(context: Context, request: QuotedRequest): NewRow {
  switch (request.kind) {
    case 'decide': {
      const { question, choice } = request;

      return { kind: 'row', row: { ...context.base, kind: 'typed', question, choice } };
    }

    case 'agree':
    case 'agree-box':
      return { kind: 'row', row: { ...context.base, kind: 'agreement', choice: request.choice } };

    case 'correct':
      return getCorrection(context, request);
    case 'correct-run':
    case 'confirm-run':
      return getRunAnswer(context, request);
  }
}

function getCorrection(
  context: Context,
  request: Extract<DecisionRequest, { kind: 'correct' }>,
): NewRow {
  const { corrects, question, choice } = request;

  if (corrects !== undefined) {
    const corrected = context.rows.find((row) => row.id === corrects);

    if (corrected === undefined) {
      return {
        kind: 'failure',
        detail: `the decision record holds no row ${ corrects }; give an id the record holds`,
      };
    }

    // A row the command wrote was given when the person typed the line it
    // quotes, which can be before the row was written; any other row was
    // given when it was written. A run's model row can be corrected by its id
    // as well as by its number, so the rule holds for every kind.
    const said = 'quoteTime' in corrected ? corrected.quoteTime : corrected.time;
    const early = checkLater(context.base.quoteTime, `row ${ corrects }`, said);

    if (early !== undefined) {
      return early;
    }
  }

  return {
    kind: 'row',
    row: {
      ...context.base,
      kind: 'correction',
      choice,
      ...(question === undefined ? {} : { question }),
      ...(corrects === undefined ? {} : { corrects }),
    },
  };
}

function getRunAnswer(
  context: Context,
  request: Extract<DecisionRequest, { kind: 'correct-run' | 'confirm-run' }>,
): NewRow {
  const { target, base, rows } = context;
  const found = findRunDecision(target, request, rows);

  switch (found.kind) {
    case 'failure':
      return found;
    case 'unrecorded':
    case 'untimed':
      return { kind: 'failure', detail: getUnboundDetail(found, request.kind) };
    case 'decision':
      break;
  }

  const early = checkLater(base.quoteTime, `decision row ${ String(request.row) }`, found.time);

  if (early !== undefined) {
    return early;
  }

  const { id, subject } = found.model;

  return {
    kind: 'row',
    row: request.kind === 'confirm-run'
      ? { ...base, kind: 'confirmation', confirms: id }
      : { ...base, kind: 'correction', choice: request.choice, corrects: id },
    // The run and the subject show which decision a number bound to, since
    // with no run named the number binds to a run the person did not name.
    answers: `for decision ${ String(request.row) } ${ JSON.stringify(subject) } of run ${
      found.run }`,
  };
}

// Why a number binds to no decision the command can answer, and what the main
// agent does with the answer instead: a correction still says what the person
// chose, so it is recorded with no number; an ok says nothing, and recorded
// as a correction it would outweigh the rest.
function getUnboundDetail(
  found: Extract<RunDecision, { kind: 'unrecorded' | 'untimed' }>,
  answer: Extract<DecisionRequest, { kind: 'correct-run' | 'confirm-run' }>['kind'],
): string {
  if (answer === 'correct-run') {
    return `${ found.cause }; ${ NO_ROW_NUMBER }`;
  }

  const unconfirmed = found.kind === 'unrecorded' ? NOTHING_TO_CONFIRM : CANNOT_CONFIRM;

  return `${ found.cause }, ${ unconfirmed }; ${ GO_ON }`;
}

// The rows of the person's record, or why the directory or a month file in it
// cannot be read: the person's files, not a defect of the program.
function readRecord(directory: string): ReadRecord {
  try {
    return { kind: 'rows', rows: readDecisionRows(directory).rows };
  } catch (error) {
    return {
      kind: 'failure',
      detail: `cannot read the decision record in ${ directory }: ${ getFirstLine(error) }; make `
        + 'the directory and its month files readable, then run the command again',
    };
  }
}

// Why a quoted line typed at quoteTime cannot answer the row named by label,
// given at rowTime: a line that is not later was typed before the person saw
// the row.
function checkLater(
  quoteTime: string,
  label: string,
  rowTime: string,
): Extract<NewRow, { kind: 'failure' }> | undefined {
  return Date.parse(quoteTime) <= Date.parse(rowTime)
    ? {
      kind: 'failure',
      detail: `the quoted line, typed at ${ quoteTime }, is not later than ${ label } of `
        + `${ rowTime }; quote the person's answer to it`,
    }
    : undefined;
}
