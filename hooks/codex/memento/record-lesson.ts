import { lstatSync, readFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { appendDecisionRow } from '../../shared/decisions/append-decision-row.ts';
import type {
  DecisionRecordRow, LessonHome,
} from '../../shared/decisions/decision-row-kinds.ts';
import { getMonthFile } from '../../shared/decisions/get-month-file.ts';
import { isLeft } from '../../shared/decisions/is-left.ts';
import {
  type DecisionRequest, parseDecisionArgs,
} from '../../shared/decisions/parse-decision-args.ts';
import { readDecisionRows } from '../../shared/decisions/read-decision-rows.ts';
import { withLock } from '../../shared/files/with-lock.ts';
import type { Project } from '../../shared/history/project-identity.ts';
import { getMemoryDirectory, RULES } from '../../shared/memory/get-memory-directory.ts';
import { isFile } from '../../shared/memory/is-file.ts';
import { readFrontmatter } from '../../shared/memory/read-frontmatter.ts';
import {
  decisionsDirectory, personRulesDirectory,
} from '../../shared/store/layout/machine-store.ts';
import { logId } from '../session/prompt-proof.ts';
import { readDecisionRecord, type Source } from './record-choice.ts';

const ORIGIN = 'codex';
const USAGE = 'Use lesson ID --home nothing|check|repository|work|project|person --reason WHY '
  + '[--path FILE]';
const LESSON_ONLY = 'Record a lesson only for a correction or a box answer that left your '
  + 'recommendation';
const SHOW_LINE = 'Show the person this line:';
const ASK = 'Find the lesson of each such row by the steps below, put it in its one place, and '
  + 'record where with `$memento:record lesson <id> --home '
  + 'nothing|check|repository|work|project|person --reason <why> [--path <file>]`: the homes of '
  + 'steps 1 to 5 in that order, work for a repository lesson kept as a work item, --path for '
  + 'every home but nothing.';
// The order a lesson is sorted by: the lesson steps of Claude Code's
// memory/sorting/sorting.md, copied since no hook of one client imports the
// other's (tests/repository/hook-imports), with Codex's instruction file and
// start list in place of Claude Code's.
const SORTING = [
  'A lesson takes steps 1 to 5 only: write it as "When <situation>: <action>", then complete '
    + '"next time <situation>, I meet this through <channel>" with the first channel, in this '
    + 'order, that can carry it: a check; a text loaded by its path or task; a rule handed at its '
    + 'call by its event: line; the list at the session\'s start. When a rule already answers a '
    + 'correction, stop sorting: move the rule to the next channel that can carry it when it had '
    + 'not reached you, and record home nothing with its path in the reason when you had read it '
    + 'and did not follow it, since another channel would not have helped. Otherwise take the '
    + 'first step that fits.',
  '1. Nothing: the repository, git, a rule or the corrected row itself already holds it, it will '
    + 'not recur, obeying it would cost more than the mistake, or no channel can carry it. Repair '
    + 'a wrong or unread holder in place.',
  '2. A check: a program can tell the violation from valid work, and you can write the failing '
    + 'input now. Not for judgment: a check holds the form of a branch name, while whether the '
    + 'name says the work goes to step 3.',
  '3. The repository\'s own text: an agent on a fresh clone without .yapus would make the same '
    + 'mistake because of what this repository requires or ships, and a text of this repository '
    + 'can hold the fix. Not for the person\'s own word for a feature, or a trait of their '
    + 'machine or tools: that is step 5.',
  '4. This project\'s memory: the lesson is about acting in this project and is false or empty '
    + 'with the project\'s nouns removed: <mem path>/rules/<name>.md. Not when it would hold in '
    + 'another repository of the person\'s: that is step 5.',
  '5. The person\'s rules: the lesson holds beyond this project: <name>.md in <person rules>. Not '
    + 'for a step of a text the repository ships, such as a command\'s own steps: that is step 3.',
  'For steps 2 and 3: when the task you are on commits to this repository, make the change its '
    + 'own commit there; otherwise write it to <mem path>/work/<name>.md. For step 3, list the '
    + 'repository\'s instruction holders among AGENTS.md, CLAUDE.md, .claude/rules/, agent, skill '
    + 'and command texts, docs and standards; change the narrowest one that loads when the lesson '
    + 'applies, of a kind the repository already has, and edit the sentence that failed before '
    + 'you add one; AGENTS.md and CLAUDE.md take only a lesson every task needs. Ask the person '
    + 'before you add a standard or the first file of a kind the repository lacks: meanwhile '
    + 'write it to <mem path>/work/<name>.md with the question, ask in the same message, and make '
    + 'the change when the person agrees.',
  'For steps 4 and 5, save now without asking; when a rule has the same situation, rewrite that '
    + 'file; keep the description within 150 characters and the rules within the 12 entries the '
    + 'session\'s start lists; merge or shorten rules until they are, and remove one only with '
    + 'the person\'s ok. Give a rule whose situation is a gh command or an agent launch a '
    + 'frontmatter line event: "gh <group> <action>" or event: "launch <agent type>".',
  'Start every memory file with frontmatter description: "<what it holds and when to read it>", '
    + 'for a rule "When <situation>: <action>"; <name> is lowercase letters, digits and hyphens.',
].join('\n');
const MEMORY_PATH_PLACEHOLDER = '<mem path>';
const PERSON_RULES_PLACEHOLDER = '<person rules>';
const DESCRIPTION = 'description';
// The file that keeps the project's memory out of git, as
// prepare-memory-directory.ts writes it.
const IGNORE_FILE = '.gitignore';
// The description a memory file of a work item and of a rule starts with, as
// the memory start lists it.
const WORK_DESCRIPTION = '<what it holds and when to read it>';
const RULE_DESCRIPTION = 'When <situation>: <action>';
const PARENT = '..';
// The ending of a memory file and the start of a name it skips, as
// read-entries.ts reads them.
const ENDING = '.md';
const HIDDEN = '.';

type LessonRequest = Extract<DecisionRequest, { kind: 'lesson' }>;

// Where a lesson of a home with a file lies and the line the person is shown
// of it. A file of the repository may lie at any depth; a memory file lies
// directly in its directory, as the start lists it, and starts with a
// description.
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

// The checkout the thread started in, where a lesson of the repository
// lies, and the main checkout, which the row names and whose memory the
// start lists.
type Checkouts = Pick<Project, 'directory' | 'primary'>;

// A box row that left the recommendation, named by its id and its question.
export interface LeftBox {
  readonly id: string;
  readonly question: string;
}

// Writes where the lesson of a correction, or of a box answer that left the
// recommendation, went, as Claude Code's record does: nowhere, or a file the
// main agent already wrote in its home. Writes the decision record alone, so
// a lesson in the project's memory is refused until that memory has the
// ignore file $memento:organize writes. Returns the line the person
// is shown and, while another row of this session teaches a lesson with none
// recorded, the reminder with the sorting text. Throws when the words, the
// row, the file or the record do not fit, with what to do.
export function recordLesson(
  source: Source,
  checkouts: Checkouts,
  args: readonly string[],
): string {
  const project = checkouts.primary;
  const request = readLesson(args);
  const directory = decisionsDirectory(source.home);
  const session = logId(source.session);

  return withLock(directory, () => {
    const { rows, unreadable, torn } = readDecisionRecord(directory);

    if (unreadable.length > 0) {
      throw new Error(`Check the unreadable decision rows at ${ unreadable.join(', ') } `
        + 'before writing');
    }

    checkTaught(rows.find((row) => row.id === request.row), request.row);
    const report = placeLesson(source.home, checkouts, request);
    const time = new Date().toISOString();
    const { path } = getMonthFile(directory, time);
    const last = torn.find((entry) => entry.path === path);

    if (last !== undefined) {
      throw new Error(`Remove the torn last line ${ path }:${ String(last.line) } of the `
        + 'decision record before writing');
    }

    const { home, reason } = request;
    const id = appendDecisionRow(directory, {
      project, session, origin: ORIGIN, kind: 'lesson', lessonOf: request.row, home,
      ...request.path === undefined ? {} : { path: request.path }, reason,
    }, time);
    const open = findUnsorted(rows, session).filter((row) => row !== request.row);

    return [
      `recorded lesson row ${ id } for row ${ request.row }`,
      ...report === undefined ? [] : [SHOW_LINE, report],
      ...remind(source.home, project, open),
    ].join('\n');
  });
}

// The id a quoted write returned, followed, when it is a correction with no
// lesson, by the ask for its lesson, and while another row of this session
// teaches a lesson with none recorded, by the reminder; the sorting text
// follows either, since the text printed after a row is gone after a
// compaction. Reads the decision record.
export function addLessonAsks(source: Source, project: string, id: string): string {
  const open = findUnsorted(readDecisionRows(decisionsDirectory(source.home)).rows,
    logId(source.session));

  if (!open.includes(id)) {
    return [id, ...remind(source.home, project, open)].join('\n');
  }

  return [
    id, `Row ${ id } is a correction.`, ASK,
    ...reminderLine(open.filter((row) => row !== id)), getSortingText(source.home, project),
  ].join('\n');
}

// The ask for the lesson of each box row that left the recommendation, with
// the sorting text; none when no row left it.
export function askBoxLessons(
  home: string,
  project: string,
  left: readonly LeftBox[],
): readonly string[] {
  return left.length === 0 ? [] : [
    ...left.map(({ id, question }) => `The person's answer to "${ question }" left your `
      + `recommendation; it is row ${ id } of the person's decision record.`),
    ASK, getSortingText(home, project),
  ];
}

function readLesson(args: readonly string[]): LessonRequest {
  const parsed = parseDecisionArgs(args);

  if (parsed.kind !== 'request' || parsed.request.kind !== 'lesson') {
    throw new Error(USAGE);
  }

  return parsed.request;
}

// The ids of the session's rows that teach a lesson and have no lesson row.
function findUnsorted(rows: readonly DecisionRecordRow[], session: string): readonly string[] {
  const sorted = new Set(rows.flatMap((row) => (row.kind === 'lesson' ? [row.lessonOf] : [])));

  return rows.filter((row) => row.origin === ORIGIN && row.session === session
    && !sorted.has(row.id) && teaches(row)).map(({ id }) => id);
}

function teaches(row: DecisionRecordRow): boolean {
  switch (row.kind) {
    case 'correction':
      return true;
    case 'box':
      return isLeft(row);
    case 'typed':
    case 'confirmation':
    case 'model':
    case 'agreement':
    case 'lesson':
      return false;
  }
}

function remind(home: string, project: string, open: readonly string[]): readonly string[] {
  return open.length === 0 ? [] : [...reminderLine(open), getSortingText(home, project)];
}

function reminderLine(open: readonly string[]): readonly string[] {
  return open.length === 0 ? [] : [
    `Rows of this session with no lesson recorded: ${ open.join(', ') }; sort each by the `
      + 'steps below and record it with lesson <id>.',
  ];
}

// The sorting text with the project's memory and the person's rules in its
// placeholders; functions, since a replacement string would read a `$` of a
// path as a pattern.
function getSortingText(home: string, project: string): string {
  return SORTING.replaceAll(MEMORY_PATH_PLACEHOLDER, () => getMemoryDirectory(project))
    .replaceAll(PERSON_RULES_PLACEHOLDER, () => personRulesDirectory(home));
}

function checkTaught(row: DecisionRecordRow | undefined, id: string): void {
  if (row === undefined) {
    throw new Error(`The decision record holds no row ${ id }. Give the id of a correction or of `
      + 'a box answer that left your recommendation');
  }

  if (!teaches(row)) {
    throw new Error(`Row ${ id } is of kind ${ row.kind } and teaches no lesson. ${
      LESSON_ONLY }`);
  }
}

// The line the person is shown of the lesson's file, none for nothing.
// Throws when the file is not one its home takes. A relative path is read
// from the folder its home lies in: the checkout the thread started in for
// a lesson of the repository, the main checkout for one in the memory.
function placeLesson(
  home: string,
  checkouts: Checkouts,
  request: LessonRequest,
): string | undefined {
  const { path } = request;

  if (request.home === 'nothing') {
    if (path !== undefined) {
      throw new Error('--home nothing takes no --path. The reason says why the lesson goes '
        + 'nowhere');
    }

    return undefined;
  }

  if (path === undefined) {
    throw new Error(`--home ${ request.home } needs --path, the file the lesson went to`);
  }

  const fileHome = getFileHome(request.home, home, checkouts);
  const file = resolve(fileHome.kind === 'repository' ? checkouts.directory : checkouts.primary,
    path);

  if (!isUnder(file, fileHome.directory)) {
    throw new Error(`${ path } is not under ${ fileHome.directory }, where a lesson of home `
      + `${ request.home } goes. Give a path there`);
  }

  if (fileHome.kind === 'repository') {
    checkFile(file, path);

    return fileHome.report(path);
  }

  const unlisted = new Error(`${ path } is not a file the start list reads. Give a Markdown file `
    + `directly in ${ fileHome.directory }, its name not starting with a dot`);

  if (dirname(file) !== fileHome.directory || !basename(file).endsWith(ENDING)
    || basename(file).startsWith(HIDDEN)) {
    throw unlisted;
  }

  checkFile(file, path);

  if (lstatSync(file).isSymbolicLink() || lstatSync(fileHome.directory).isSymbolicLink()) {
    throw unlisted;
  }

  const memory = getMemoryDirectory(checkouts.primary);

  if (isUnder(file, memory) && !isFile(join(memory, IGNORE_FILE))) {
    throw new Error(`${ memory } has no ${ IGNORE_FILE } that keeps it out of git. Run `
      + '$memento:organize, then record the lesson');
  }

  const description = readFrontmatter(readFileSync(file, 'utf8')).fields.get(DESCRIPTION) ?? '';

  if (description === '') {
    throw new Error(`${ path } holds no description line. Start it with frontmatter `
      + `description: "${ fileHome.form }"`);
  }

  return fileHome.report(path, description);
}

function checkFile(file: string, path: string): void {
  if (!isFile(file)) {
    throw new Error(`${ path } is not a file. Write the lesson there first, then record it`);
  }
}

function getFileHome(
  lesson: Exclude<LessonHome, 'nothing'>,
  home: string,
  checkouts: Checkouts,
): FileHome {
  const memory = getMemoryDirectory(checkouts.primary);
  const { directory } = checkouts;

  switch (lesson) {
    case 'check':
      return {
        kind: 'repository', directory, report: (path) => `Lesson as a check: ${ path }`,
      };
    case 'repository':
      return {
        kind: 'repository', directory,
        report: (path) => `Lesson in the repository: ${ path }, its own commit in this work`,
      };
    case 'work':
      return {
        kind: 'memory', directory: join(memory, 'work'), form: WORK_DESCRIPTION,
        report: (path) => `Lesson kept as work: ${ path }`,
      };
    case 'project':
      return {
        kind: 'memory', directory: join(memory, RULES), form: RULE_DESCRIPTION,
        report: (path, description) => `Lesson for this project: ${ description } (${ path })`,
      };
    case 'person':
      return {
        kind: 'memory', directory: personRulesDirectory(home), form: RULE_DESCRIPTION,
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
