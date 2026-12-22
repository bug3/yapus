import assert from 'node:assert/strict';
import {
  appendFileSync, chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  addRunToIndex,
} from '../../../../../../hooks/claude/shared/afk/run-index/read-run-index.ts';
import {
  getRunDirectory,
  getRunId,
  getRunName,
  RUN_FILES,
} from '../../../../../../hooks/shared/afk/get-run-directory.ts';
import {
  getRunIndexPath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import {
  type Applied,
  applyDecisionRequest,
  type DecisionTarget,
} from '../../../../../../hooks/claude/memento/decisions/record/apply-decision-request.ts';
import type {
  RunPlace,
} from '../../../../../../hooks/claude/memento/decisions/record/find-run-decision.ts';
import {
  readSorting,
} from '../../../../../../hooks/claude/memento/memory/sorting/read-sorting.ts';
import type {
  DecisionRequest,
} from '../../../../../../hooks/shared/decisions/parse-decision-args.ts';
import type {
  DecisionRecordRow,
  NewDecisionRecordRow,
} from '../../../../../../hooks/shared/decisions/decision-row-kinds.ts';
import {
  appendDecisionRow,
} from '../../../../../../hooks/shared/decisions/append-decision-row.ts';
import {
  readDecisionRows,
} from '../../../../../../hooks/shared/decisions/read-decision-rows.ts';
import type {
  LoggedPrompt,
} from '../../../../../../hooks/shared/recall/format-recall.ts';
import {
  getHarnessDirectory,
  getSessionPath,
} from '../../../../../../hooks/shared/sessions/get-session-path.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import type { TempFile } from '../../../../../helpers/make-temp-repo.ts';
import { makeMemoryProject } from '../../../../../helpers/memory/make-memory-project.ts';
import { makeDecisionRecord } from '../../../shared/decisions/helpers/make-decision-record.ts';

const PERSON_SESSION = 'person-session';
const RUN_SESSION = 'afk-session';
const OTHER_RUN_SESSION = 'other-afk-session';
const STARTED = '2026-12-01T10:00:00.000Z';
const LATER_STARTED = '2026-12-01T11:00:00.000Z';
const RECORDED = '2026-12-01T12:10:00.000Z';
const NOW = '2026-12-01T12:30:00.000Z';
const EARLIER: LoggedPrompt = {
  time: '2026-12-01T09:00:00.000Z',
  prompt: 'Keep the config in JSON, please.',
};
const ANSWER: LoggedPrompt = {
  time: '2026-12-01T12:00:00.000Z',
  prompt: '2 ok\n2 -> YAML instead',
};
const MODEL_ROW = {
  kind: 'model',
  session: RUN_SESSION,
  run: getRunId(STARTED),
  runRow: 2,
  subject: 'the config format',
  choice: 'JSON',
  reason: 'the project reads JSON',
  source: 'recommendation',
  question: 'Which format?',
} as const;
// The rows of the run's record.jsonl: a question, the decision answering it,
// two proposal rows an older run wrote, a revision and a decision the
// person's record holds no model row of.
const RUN_ROWS = [
  { n: 1, time: '2026-12-01T10:01:00.000Z', kind: 'question', text: 'Which format?' },
  { n: 2, time: '2026-12-01T10:02:00.000Z', kind: 'decision', choice: 'JSON' },
  { n: 3, time: '2026-12-01T10:03:00.000Z', kind: 'proposal', scope: 'all' },
  { n: 4, time: '2026-12-01T10:04:00.000Z', kind: 'proposal', scope: 'project' },
  { n: 5, time: '2026-12-01T10:05:00.000Z', kind: 'revision', hash: 'h', reason: 'r' },
  { n: 6, time: '2026-12-01T10:06:00.000Z', kind: 'decision', choice: 'tabs' },
] as const;

// A box question with a recommended option, as the capture writes it.
const BOX = {
  kind: 'box',
  session: PERSON_SESSION,
  question: 'Which format?',
  header: 'Format',
  options: [
    { label: 'JSON (Recommended)', description: 'the project reads JSON' },
    { label: 'YAML', description: 'easier to read' },
  ],
  multiSelect: false,
  recommended: ['JSON (Recommended)'],
} as const;
const RULE = '.yapus/memory/rules/config-format.md';
const RULE_TEXT = '---\ndescription: "When a config is written: use YAML"\n---\n\nUse YAML.\n';
const WORK = '.yapus/memory/work/config-format.md';
const WORK_TEXT = '---\ndescription: "Where the config format is decided"\n---\n';
const NO_LESSON = 'record a lesson only for a correction or a box answer that left your '
  + 'recommendation';

interface Project {
  readonly target: DecisionTarget;
  // The name of the run's directory.
  readonly run: string;
  // The id of the model row of the run's decision row 2.
  readonly modelId: string;
}

// A project whose session logged the prompts, with one afk run of the rows
// above in the run index and a person's record holding the model row of its
// decision row 2.
function makeProject(t: TestContext, prompts: readonly LoggedPrompt[]): Project {
  const projectRoot = makeTempDir(t);
  const dataDir = makeTempDir(t);
  const record = makeDecisionRecord(t, [
    { time: RUN_ROWS[1].time, row: { ...MODEL_ROW, project: projectRoot } },
  ]);
  const runDirectory = writeRun({ dataDir, projectRoot }, STARTED, RUN_ROWS);

  writePromptLog(projectRoot, PERSON_SESSION, prompts);

  return {
    target: { recordDirectory: record.directory, dataDir, sessionId: PERSON_SESSION, projectRoot },
    run: getRunName(runDirectory),
    modelId: record.ids[0] ?? '',
  };
}

// A run of RUN_SESSION in the project, started at the time, with the rows in
// its record.jsonl, added to the data dir's run index.
function writeRun(
  place: Pick<RunPlace, 'dataDir' | 'projectRoot'>,
  startedAt: string,
  rows: readonly object[],
): string {
  const { dataDir, projectRoot } = place;
  const runDirectory = getRunDirectory(projectRoot, RUN_SESSION, startedAt);

  mkdirSync(runDirectory, { recursive: true });
  writeFileSync(join(runDirectory, RUN_FILES.record), toLines(rows));
  addRunToIndex(dataDir, { runDirectory, runId: getRunId(startedAt) });

  return runDirectory;
}

// A decision row 7 whose time no clock reads, appended to the run's
// record.jsonl, and its model row in the person's record, so the record
// holds two rows.
function appendUntimedDecision(project: Project): void {
  const { projectRoot, recordDirectory } = project.target;
  const runDirectory = getRunDirectory(projectRoot, RUN_SESSION, STARTED);

  appendFileSync(join(runDirectory, RUN_FILES.record), toLines([
    { n: 7, time: 'not a time', kind: 'decision', choice: 'tabs' },
  ]));
  appendDecisionRow(recordDirectory, { ...MODEL_ROW, runRow: 7, project: projectRoot }, STARTED);
}

// A typed decision quoting the line typed at the quote time, recorded at
// RECORDED, after the person had typed ANSWER, and its id.
function appendTyped(project: Project, quote: string, quoteTime: string): string {
  const { projectRoot, recordDirectory } = project.target;

  return appendDecisionRow(recordDirectory, {
    kind: 'typed',
    project: projectRoot,
    session: PERSON_SESSION,
    question: 'Which format?',
    choice: 'JSON',
    quote,
    quoteTime,
  }, RECORDED);
}

function writePromptLog(
  projectRoot: string,
  sessionId: string,
  prompts: readonly LoggedPrompt[],
): void {
  const path = getSessionPath(getHarnessDirectory(projectRoot, 'claude'), sessionId, EARLIER.time);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, toLines(prompts));
}

// A file where a record directory is expected, in a temporary directory.
function makeFile(t: TestContext): string {
  const path = join(makeTempDir(t), 'decisions');

  writeFileSync(path, '');

  return path;
}

function toLines(rows: readonly object[]): string {
  return rows.map((row) => `${ JSON.stringify(row) }\n`).join('');
}

function apply(project: Project, request: DecisionRequest): Applied {
  return applyDecisionRequest(project.target, request, NOW);
}

function readRows(project: Project): readonly DecisionRecordRow[] {
  return readDecisionRows(project.target.recordDirectory).rows;
}

function getPersonRules(project: Project): string {
  return join(dirname(project.target.recordDirectory), 'rules');
}

// The line asking for the lesson of the correction row id and the sorting
// text, each ending in a newline.
function getLessonAsk(project: Project, id: string): string {
  return `${ getLessonLine(id) }\n${ readSortingText(project) }\n`;
}

function getLessonLine(id: string): string {
  return `Row ${ id } is a correction: find its lesson by the steps below, put it in its one `
    + `place, and record where with this command's \`lesson ${ id } --home `
    + 'nothing|check|repository|work|project|person --reason <why> [--path <file>]`: the homes '
    + 'of steps 1 to 5 in that order, work for a repository lesson kept as a work item, --path '
    + 'for every home but nothing.';
}

function getReminder(ids: string): string {
  return `Rows of this session with no lesson recorded: ${ ids }; run \`sorting\` for the steps `
    + 'and record each with lesson <id>.\n';
}

// The sorting text with the project's memory and the person's rules in its
// placeholders.
function readSortingText(project: Project): string {
  const sorting = readSorting({
    memory: join(project.target.projectRoot, '.yapus', 'memory'),
    personRules: getPersonRules(project),
  });

  assert.ok(sorting.kind === 'text');

  return sorting.text;
}

function getQuoted(project: Project, quote: string, quoteTime: string): object {
  return {
    n: 2,
    time: NOW,
    project: project.target.projectRoot,
    session: PERSON_SESSION,
    quote,
    quoteTime,
  };
}

test('decide writes a typed row with the quoted line\'s time and asks for no lesson', (t) => {
  const project = makeProject(t, [EARLIER, ANSWER]);
  const applied = apply(project, {
    kind: 'decide',
    question: 'Which format?',
    choice: 'JSON',
    quote: 'config in JSON',
  });

  assert.deepEqual(applied, { kind: 'text', text: 'recorded typed row 2026-12:2\n' });
  assert.deepEqual(readRows(project)[1], {
    id: '2026-12:2',
    ...getQuoted(project, 'config in JSON', EARLIER.time),
    kind: 'typed',
    question: 'Which format?',
    choice: 'JSON',
  });
});

test('agree writes an agreement row with the quoted line\'s time and asks for no rule', (t) => {
  const project = makeProject(t, [EARLIER, ANSWER]);
  const applied = apply(project, {
    kind: 'agree',
    choice: 'agreement 0123456789ab',
    quote: 'config in JSON',
  });

  assert.deepEqual(applied, { kind: 'text', text: 'recorded agreement row 2026-12:2\n' });
  assert.deepEqual(readRows(project)[1], {
    id: '2026-12:2',
    ...getQuoted(project, 'config in JSON', EARLIER.time),
    kind: 'agreement',
    choice: 'agreement 0123456789ab',
  });
});

test('agree refuses a quote no line of the session holds and writes nothing', (t) => {
  const project = makeProject(t, [EARLIER]);
  const applied = apply(project, {
    kind: 'agree',
    choice: 'agreement 0123456789ab',
    quote: 'ok, go ahead',
  });

  assert.equal(applied.kind, 'failure');
  assert.equal(readRows(project).length, 1);
});

test('agree-box writes an agreement row with the box answer and its time', (t) => {
  const project = makeProject(t, []);

  appendRow(project, { ...BOX, answer: 'JSON (Recommended)', form: 'took-recommended' });

  const boxTime = readRows(project)[1]?.time;
  const applied = apply(project, {
    kind: 'agree-box',
    choice: 'agreement 0123456789ab',
    answer: 'JSON (Recommended)',
  });

  assert.deepEqual(applied, { kind: 'text', text: 'recorded agreement row 2026-12:3\n' });
  assert.deepEqual(readRows(project)[2], {
    id: '2026-12:3',
    n: 3,
    time: NOW,
    project: project.target.projectRoot,
    session: PERSON_SESSION,
    kind: 'agreement',
    choice: 'agreement 0123456789ab',
    quote: 'JSON (Recommended)',
    quoteTime: boxTime,
  });
});

test('agree-box refuses with no box answer of the session and writes nothing', (t) => {
  const project = makeProject(t, [ANSWER]);
  const applied = apply(project, {
    kind: 'agree-box',
    choice: 'agreement 0123456789ab',
    answer: 'JSON (Recommended)',
  });

  assert.equal(applied.kind, 'failure');
  assert.equal(readRows(project).length, 1);
});

test('decide keeps a quote holding a no-break space as given', (t) => {
  const typed = { time: ANSWER.time, prompt: 'use YAML here' };
  const project = makeProject(t, [EARLIER, typed]);
  const applied = apply(project, {
    kind: 'decide',
    question: 'Which format?',
    choice: 'YAML',
    quote: 'use\u00A0YAML',
  });

  assert.equal(applied.kind, 'text');
  assert.deepEqual(readRows(project)[1], {
    id: '2026-12:2',
    ...getQuoted(project, 'use\u00A0YAML', ANSWER.time),
    kind: 'typed',
    question: 'Which format?',
    choice: 'YAML',
  });
});

test('decide refuses a quote no line of the session holds and writes nothing', (t) => {
  const project = makeProject(t, [EARLIER]);
  const applied = apply(project, {
    kind: 'decide',
    question: 'Which format?',
    choice: 'YAML',
    quote: 'use YAML',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: 'no line the person typed in this session holds the quote "use YAML"; quote the '
      + 'person\'s words as typed',
  });
  assert.equal(readRows(project).length, 1);
});

test('decide refuses a quote only a line whose time cannot be read holds', (t) => {
  const project = makeProject(t, [{ time: 'not a time', prompt: 'use YAML' }]);
  const applied = apply(project, {
    kind: 'decide',
    question: 'Which format?',
    choice: 'YAML',
    quote: 'use YAML',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: 'no line the person typed in this session holds the quote "use YAML"; quote the '
      + 'person\'s words as typed',
  });
  assert.equal(readRows(project).length, 1);
});

test('decide takes the newest line holding the quote whose time can be read', (t) => {
  const project = makeProject(t, [EARLIER, { time: 'not a time', prompt: 'JSON' }]);
  const applied = apply(project, {
    kind: 'decide',
    question: 'Which format?',
    choice: 'JSON',
    quote: 'JSON',
  });

  assert.equal(applied.kind, 'text');
  assert.deepEqual(readRows(project)[1], {
    id: '2026-12:2',
    ...getQuoted(project, 'JSON', EARLIER.time),
    kind: 'typed',
    question: 'Which format?',
    choice: 'JSON',
  });
});

test('decide refuses in a session with no prompt log', (t) => {
  const project = makeProject(t, []);
  const target = { ...project.target, sessionId: 'other-session' };
  const applied = applyDecisionRequest(target, {
    kind: 'decide',
    question: 'Which format?',
    choice: 'JSON',
    quote: 'JSON',
  }, NOW);

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: 'this session has no prompt log, which a session switched off does not keep; record '
      + 'nothing the person did not type here',
  });
  assert.equal(readRows(project).length, 1);
});

test('correct writes a correction row and asks for its lesson by the sorting text', (t) => {
  const project = makeProject(t, [EARLIER, ANSWER]);
  const applied = apply(project, { kind: 'correct', choice: 'YAML', quote: 'YAML instead' });

  assert.deepEqual(applied, {
    kind: 'text',
    text: `recorded correction row 2026-12:2\n${ getLessonAsk(project, '2026-12:2') }`,
  });
  assert.deepEqual(readRows(project)[1], {
    id: '2026-12:2',
    ...getQuoted(project, 'YAML instead', ANSWER.time),
    kind: 'correction',
    choice: 'YAML',
  });
});

test('correct --corrects writes the id of a row the record holds', (t) => {
  const project = makeProject(t, [ANSWER]);
  const applied = apply(project, {
    kind: 'correct',
    choice: 'YAML',
    quote: 'YAML',
    question: 'Which format?',
    corrects: project.modelId,
  });

  assert.equal(applied.kind, 'text');
  assert.deepEqual(readRows(project)[1], {
    id: '2026-12:2',
    ...getQuoted(project, 'YAML', ANSWER.time),
    kind: 'correction',
    choice: 'YAML',
    question: 'Which format?',
    corrects: '2026-12:1',
  });
});

test('correct --corrects refuses an id the record does not hold', (t) => {
  const project = makeProject(t, [ANSWER]);
  const applied = apply(project, {
    kind: 'correct',
    choice: 'YAML',
    quote: 'YAML',
    corrects: '2026-12:9',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: 'the decision record holds no row 2026-12:9; give an id the record holds',
  });
  assert.equal(readRows(project).length, 1);
});

test('correct --corrects refuses a quote only a line older than the row holds', (t) => {
  const project = makeProject(t, [EARLIER, ANSWER]);
  const applied = apply(project, {
    kind: 'correct',
    choice: 'JSON',
    quote: 'JSON, please',
    corrects: project.modelId,
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `the quoted line, typed at ${ EARLIER.time }, is not later than row 2026-12:1 of `
      + `${ RUN_ROWS[1].time }; quote the person's answer to it`,
  });
  assert.equal(readRows(project).length, 1);
});

test('correct --corrects of a typed row takes a line later than the line it quotes', (t) => {
  const project = makeProject(t, [EARLIER, ANSWER]);
  const typed = appendTyped(project, 'config in JSON', EARLIER.time);
  const applied = apply(project, {
    kind: 'correct',
    choice: 'YAML',
    quote: 'YAML instead',
    corrects: typed,
  });

  assert.equal(applied.kind, 'text');
  assert.deepEqual(readRows(project)[2], {
    id: '2026-12:3',
    ...getQuoted(project, 'YAML instead', ANSWER.time),
    n: 3,
    kind: 'correction',
    choice: 'YAML',
    corrects: '2026-12:2',
  });
});

test('correct --corrects of a typed row refuses a line older than the line it quotes', (t) => {
  const project = makeProject(t, [EARLIER, ANSWER]);
  const typed = appendTyped(project, 'YAML instead', ANSWER.time);
  const applied = apply(project, {
    kind: 'correct',
    choice: 'JSON',
    quote: 'JSON, please',
    corrects: typed,
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `the quoted line, typed at ${ EARLIER.time }, is not later than row 2026-12:2 of `
      + `${ ANSWER.time }; quote the person's answer to it`,
  });
  assert.equal(readRows(project).length, 2);
});

test('correct --corrects names the record and the cause when the record cannot be read', (t) => {
  const project = makeProject(t, [ANSWER]);
  const recordDirectory = makeFile(t);
  const applied = applyDecisionRequest({ ...project.target, recordDirectory }, {
    kind: 'correct',
    choice: 'YAML',
    quote: 'YAML',
    corrects: project.modelId,
  }, NOW);

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `cannot read the decision record in ${ recordDirectory }: ENOTDIR: not a directory, `
      + `scandir '${ recordDirectory }'; make the directory and its month files readable, then `
      + 'run the command again',
  });
});

test('confirm names the record and the cause when a month file cannot be read', (t) => {
  const project = makeProject(t, [ANSWER]);
  const { recordDirectory } = project.target;

  mkdirSync(join(recordDirectory, '2026-11.jsonl'));
  const applied = apply(project, { kind: 'confirm-run', row: 2, quote: '2 ok' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `cannot read the decision record in ${ recordDirectory }: EISDIR: illegal operation `
      + 'on a directory, read; make the directory and its month files readable, then run the '
      + 'command again',
  });
});

test('confirm names the run index and the cause when it cannot be read', (t) => {
  const project = makeProject(t, [ANSWER]);
  const index = getRunIndexPath(project.target.dataDir);

  rmSync(index);
  mkdirSync(index);
  const applied = apply(project, { kind: 'confirm-run', row: 2, quote: '2 ok' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `cannot read ${ index }: EISDIR: illegal operation on a directory, read; make the `
      + 'file readable, then run the command again',
  });
  assert.equal(readRows(project).length, 1);
});

test('confirm names the run\'s record and the cause when it cannot be read', (t) => {
  const project = makeProject(t, [ANSWER]);
  // The run index names the run directory by its real path.
  const record = join(realpathSync(getRunDirectory(project.target.projectRoot, RUN_SESSION,
    STARTED)), RUN_FILES.record);

  rmSync(record);
  mkdirSync(record);
  const applied = apply(project, { kind: 'confirm-run', row: 2, quote: '2 ok' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `cannot read ${ record }: EISDIR: illegal operation on a directory, read; make the `
      + 'file readable, then run the command again',
  });
  assert.equal(readRows(project).length, 1);
});

test('confirm binds a decision row of the project\'s last run to its model row', (t) => {
  const project = makeProject(t, [EARLIER, ANSWER]);

  // A later run of another project in the same run index is not this one's.
  writeRun({ dataDir: project.target.dataDir, projectRoot: makeTempDir(t) }, LATER_STARTED, []);
  const applied = apply(project, { kind: 'confirm-run', row: 2, quote: '2 ok' });

  assert.deepEqual(applied, {
    kind: 'text',
    text: 'recorded confirmation row 2026-12:2 for decision 2 "the config format" of run '
      + `${ project.run }\n`,
  });
  assert.deepEqual(readRows(project)[1], {
    id: '2026-12:2',
    ...getQuoted(project, '2 ok', ANSWER.time),
    kind: 'confirmation',
    confirms: '2026-12:1',
  });
});

test('confirm refuses a quote only a line older than the decision row holds', (t) => {
  const project = makeProject(t, [EARLIER, ANSWER]);
  const applied = apply(project, { kind: 'confirm-run', row: 2, quote: 'JSON, please' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `the quoted line, typed at ${ EARLIER.time }, is not later than decision row 2 of `
      + `${ RUN_ROWS[1].time }; quote the person's answer to it`,
  });
  assert.equal(readRows(project).length, 1);
});

test('correct of a row number writes a correction of its model row and asks for its '
  + 'lesson', (t) => {
  const project = makeProject(t, [ANSWER]);
  const applied = apply(project, {
    kind: 'correct-run',
    row: 2,
    choice: 'YAML',
    quote: '2 -> YAML instead',
  });

  assert.deepEqual(applied, {
    kind: 'text',
    text: 'recorded correction row 2026-12:2 for decision 2 "the config format" of run '
      + `${ project.run }\n${ getLessonAsk(project, '2026-12:2') }`,
  });
  assert.deepEqual(readRows(project)[1], {
    id: '2026-12:2',
    ...getQuoted(project, '2 -> YAML instead', ANSWER.time),
    kind: 'correction',
    choice: 'YAML',
    corrects: '2026-12:1',
  });
});

test('correct of a row number refuses a quote only a line older than the row holds', (t) => {
  const project = makeProject(t, [EARLIER, ANSWER]);
  const applied = apply(project, {
    kind: 'correct-run',
    row: 2,
    choice: 'JSON',
    quote: 'JSON, please',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `the quoted line, typed at ${ EARLIER.time }, is not later than decision row 2 of `
      + `${ RUN_ROWS[1].time }; quote the person's answer to it`,
  });
  assert.equal(readRows(project).length, 1);
});

test('correct --run binds to the run named when a later run of the project exists', (t) => {
  const project = makeProject(t, [ANSWER]);

  writeRun(project.target, LATER_STARTED, []);
  const applied = apply(project, {
    kind: 'correct-run',
    row: 2,
    choice: 'YAML',
    quote: 'YAML',
    run: project.run,
  });

  assert.equal(applied.kind, 'text');
  assert.equal(readRows(project)[1]?.kind, 'correction');
});

test('confirm with no run named binds to the last run of the session it is given in', (t) => {
  const project = makeProject(t, [EARLIER]);

  const { dataDir, projectRoot } = project.target;
  // The report of the run of RUN_SESSION is answered in that session after a
  // later run of another session in the project started.
  const later = getRunDirectory(projectRoot, OTHER_RUN_SESSION, LATER_STARTED);

  mkdirSync(later, { recursive: true });
  addRunToIndex(dataDir, { runDirectory: later, runId: getRunId(LATER_STARTED) });
  writePromptLog(projectRoot, RUN_SESSION, [ANSWER]);
  const target = { ...project.target, sessionId: RUN_SESSION };
  const request = { kind: 'confirm-run', row: 2, quote: '2 ok' } as const;
  const applied = applyDecisionRequest(target, request, NOW);

  assert.deepEqual(applied, {
    kind: 'text',
    text: 'recorded confirmation row 2026-12:2 for decision 2 "the config format" of run '
      + `${ project.run }\n`,
  });
  assert.deepEqual(readRows(project)[1], {
    id: '2026-12:2',
    ...getQuoted(project, '2 ok', ANSWER.time),
    session: RUN_SESSION,
    kind: 'confirmation',
    confirms: '2026-12:1',
  });
});

test('confirm with no run named refuses a row the project\'s last run does not hold', (t) => {
  const project = makeProject(t, [ANSWER]);
  const later = writeRun(project.target, LATER_STARTED, []);
  const applied = apply(project, { kind: 'confirm-run', row: 2, quote: '2 ok' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `there is no row 2 of run ${ getRunName(later) }; give the number the report shows`,
  });
});

test('confirm refuses a run directory name the run index does not hold', (t) => {
  const project = makeProject(t, [ANSWER]);
  const applied = apply(project, {
    kind: 'confirm-run',
    row: 2,
    quote: '2 ok',
    run: 'gone/01T09-00-00Z',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: 'the run index holds no afk run gone/01T09-00-00Z of this project; name the run by '
      + `its directory under ${ join(project.target.projectRoot, '.yapus', 'afk') }`,
  });
});

test('confirm refuses a proposal row of an older run as a row of another kind', (t) => {
  const project = makeProject(t, [ANSWER]);
  const applied = apply(project, { kind: 'confirm-run', row: 3, quote: '2 ok' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `row 3 of run ${ project.run } is a proposal row; confirm or correct a decision row`,
  });
  assert.equal(readRows(project).length, 1);
});

test('confirm refuses a run row of another kind', (t) => {
  const project = makeProject(t, [ANSWER]);
  const applied = apply(project, { kind: 'confirm-run', row: 5, quote: '2 ok' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `row 5 of run ${ project.run } is a revision row; confirm or correct a decision row`,
  });
});

test('confirm records nothing for a decision row whose time cannot be read', (t) => {
  const project = makeProject(t, [ANSWER]);

  appendUntimedDecision(project);
  const applied = apply(project, { kind: 'confirm-run', row: 7, quote: '2 ok' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `row 7 of run ${ project.run } has no time that can be read, so it cannot be `
      + 'confirmed; record nothing for this answer and go on',
  });
  assert.equal(readRows(project).length, 2);
});

test('confirm names the missing model row before a decision row\'s unread time', (t) => {
  const project = makeProject(t, [ANSWER]);
  const { projectRoot } = project.target;

  appendFileSync(join(getRunDirectory(projectRoot, RUN_SESSION, STARTED), RUN_FILES.record),
    toLines([{ n: 7, time: 'not a time', kind: 'decision', choice: 'tabs' }]));
  const applied = apply(project, { kind: 'confirm-run', row: 7, quote: '2 ok' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `the decision record holds no model row of row 7 of run ${ project.run }, so there is `
      + 'nothing to confirm; record nothing for this answer and go on',
  });
  assert.equal(readRows(project).length, 1);
});

test('correct of a row number refuses a decision row whose time cannot be read', (t) => {
  const project = makeProject(t, [ANSWER]);

  appendUntimedDecision(project);
  const applied = apply(project, {
    kind: 'correct-run',
    row: 7,
    choice: 'YAML',
    quote: '2 -> YAML instead',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `row 7 of run ${ project.run } has no time that can be read; record the answer with `
      + 'correct and no row number',
  });
  assert.equal(readRows(project).length, 2);
});

test('confirm records nothing for a decision row the record holds no model row of', (t) => {
  const project = makeProject(t, [ANSWER]);
  const applied = apply(project, { kind: 'confirm-run', row: 6, quote: '2 ok' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `the decision record holds no model row of row 6 of run ${ project.run }, so there is `
      + 'nothing to confirm; record nothing for this answer and go on',
  });
  assert.equal(readRows(project).length, 1);
});

test('correct of a row number the record holds no model row of asks for no number', (t) => {
  const project = makeProject(t, [ANSWER]);
  const applied = apply(project, {
    kind: 'correct-run',
    row: 6,
    choice: 'spaces',
    quote: '2 -> YAML instead',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `the decision record holds no model row of row 6 of run ${ project.run }; record the `
      + 'answer with correct and no row number',
  });
  assert.equal(readRows(project).length, 1);
});

test('confirm with no run named records nothing in a project with no run', (t) => {
  const project = makeProject(t, [ANSWER]);
  const projectRoot = makeTempDir(t);

  writePromptLog(projectRoot, PERSON_SESSION, [ANSWER]);
  const target = { ...project.target, projectRoot };
  const request = { kind: 'confirm-run', row: 2, quote: '2 ok' } as const;
  const applied = applyDecisionRequest(target, request, NOW);

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: 'the run index holds no afk run of this project, so there is nothing to confirm; '
      + 'record nothing for this answer and go on',
  });
  assert.equal(readRows(project).length, 1);
});

// A row of each kind with no project, which the project fills in.
type Unplaced<Row> = Row extends NewDecisionRecordRow ? Omit<Row, 'project'> : never;

// A row the person's record holds after the model row, written at RECORDED,
// and its id.
function appendRow(project: Project, row: Unplaced<NewDecisionRecordRow>): string {
  const { recordDirectory, projectRoot } = project.target;

  return appendDecisionRow(recordDirectory, { ...row, project: projectRoot }, RECORDED);
}

function appendCorrection(project: Project): string {
  return appendRow(project, {
    kind: 'correction',
    session: PERSON_SESSION,
    choice: 'YAML',
    quote: 'YAML instead',
    quoteTime: ANSWER.time,
  });
}

// The text written to the path, read from the root, its directories made.
function writeText(root: string, path: string, text: string): void {
  const file = join(root, path);

  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const REPOSITORY_LESSON = { kind: 'lesson', home: 'repository', reason: 'r' } as const;

// Makes the project a repository with one commit and adds the worktree.
function addWorktree({ target: { projectRoot } }: Project, worktree: string): void {
  runGit(['init', '--quiet'], projectRoot);
  runGit(['config', 'user.name', 'Test'], projectRoot);
  runGit(['config', 'user.email', 'test@example.invalid'], projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'start'], projectRoot);
  runGit(['worktree', 'add', '--quiet', worktree], projectRoot);
}

function getLessonRow(project: Project, lessonOf: string, fields: object): object {
  return {
    id: '2026-12:3',
    n: 3,
    time: NOW,
    project: project.target.projectRoot,
    session: PERSON_SESSION,
    kind: 'lesson',
    lessonOf,
    ...fields,
  };
}

test('lesson of a correction in the project\'s rules writes its row and the line to show', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);

  writeText(project.target.projectRoot, RULE, RULE_TEXT);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'project',
    path: RULE,
    reason: 'every config of this project',
  });

  assert.deepEqual(applied, {
    kind: 'text',
    text: 'recorded lesson row 2026-12:3 for row 2026-12:2\nShow the person this line:\nLesson '
      + `for this project: When a config is written: use YAML (${ RULE })\n`,
  });
  assert.deepEqual(readRows(project)[2], getLessonRow(project, correction, {
    home: 'project',
    path: RULE,
    reason: 'every config of this project',
  }));
});

test('lesson in the project\'s memory gives it the ignore file it lacks', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const memory = join(project.target.projectRoot, '.yapus', 'memory');

  writeText(project.target.projectRoot, RULE, RULE_TEXT);
  apply(project, { kind: 'lesson', row: correction, home: 'project', path: RULE, reason: 'r' });

  assert.equal(readFileSync(join(memory, '.gitignore'), 'utf8'), '*\n');
});

test('lesson kept as work gives the project\'s memory the ignore file it lacks', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const memory = join(project.target.projectRoot, '.yapus', 'memory');

  writeText(project.target.projectRoot, WORK, WORK_TEXT);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'work',
    path: WORK,
    reason: 'the person decides the standard',
  });

  assert.deepEqual(applied, {
    kind: 'text',
    text: 'recorded lesson row 2026-12:3 for row 2026-12:2\nShow the person this line:\nLesson '
      + `kept as work: ${ WORK }\n`,
  });
  assert.equal(readFileSync(join(memory, '.gitignore'), 'utf8'), '*\n');
});

test('lesson of a box answer that left the recommendation goes to the person\'s rules', (t) => {
  const project = makeProject(t, []);
  const box = appendRow(project, { ...BOX, answer: 'YAML', form: 'other-option' });
  const rule = join(getPersonRules(project), 'config-format.md');

  writeText(getPersonRules(project), 'config-format.md', RULE_TEXT);
  const applied = apply(project, {
    kind: 'lesson',
    row: box,
    home: 'person',
    path: rule,
    reason: 'every project',
  });

  assert.deepEqual(applied, {
    kind: 'text',
    text: 'recorded lesson row 2026-12:3 for row 2026-12:2\nShow the person this line:\nLesson '
      + `for every project: When a config is written: use YAML (${ rule })\n`,
  });
});

// A project whose memory holds the project's files, and whose person's record
// lies beside the rules directory holding the person's files, as the record
// lies beside them in the machine store, so the memory start reads the
// person's rules there; and the root of those files.
function makeConfigProject(
  t: TestContext,
  files: { readonly project: readonly TempFile[]; readonly person: readonly TempFile[] },
): { project: Project; config: string } {
  const project = makeProject(t, []);
  const projectRoot = makeMemoryProject(t, files.project);
  const config = makeMemoryProject(t, files.person);
  const recordDirectory = join(config, '.yapus', 'memory', 'decisions');

  return {
    project: { ...project, target: { ...project.target, projectRoot, recordDirectory } },
    config,
  };
}

// A rule file whose description holds the characters.
function getRuleText(description: string): string {
  return `---\ndescription: "${ description }"\n---\n`;
}

// Fifty-nine rules whose lines take 99 characters each in the list.
const LISTED_RULES: readonly TempFile[] = [...Array.from({ length: 59 }).keys()].map((index) => ({
  path: `rules/rule-${ String(index + 10) }.md`,
  text: getRuleText('d'.repeat(80)),
}));
const CONFIG_RULE = 'config-format.md';

test('lesson in the project\'s rules lists the rules their group\'s share cuts', (t) => {
  // Eleven of the sixty rules fit in the project's share, the saved rule's line being short.
  const { project } = makeConfigProject(t, {
    project: [...LISTED_RULES, { path: `rules/${ CONFIG_RULE }`, text: RULE_TEXT }],
    person: [],
  });
  const correction = appendCorrection(project);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'project',
    path: RULE,
    reason: 'every config of this project',
  });

  assert.deepEqual(applied, {
    kind: 'text',
    text: 'recorded lesson row 2026-12:2 for row 2026-12:1\nShow the person this line:\nLesson '
      + `for this project: When a config is written: use YAML (${ RULE })\n`
      + 'After this save the list at the session\'s start would hold the lines below; merge or '
      + 'shorten rules until the lines this save caused are gone, and remove one only with the '
      + 'person\'s ok:\n'
      + '.yapus/memory/rules/: 49 rules cut from this list by their group\'s share; read them all'
      + ' with grep "^description:" \'.yapus/memory/rules/\'*.md, then merge or shorten rules'
      + ' until none is cut, and remove one only with the person\'s ok.\n',
  });
});

test('lesson in the person\'s rules lists a description past the limit by its path', (t) => {
  const description = `When a config is written: ${ 'y'.repeat(130) }`;
  const { project, config } = makeConfigProject(t, {
    project: [],
    person: [{ path: `rules/${ CONFIG_RULE }`, text: getRuleText(description) }],
  });
  const correction = appendCorrection(project);
  const rule = join(config, '.yapus', 'memory', 'rules', CONFIG_RULE);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'person',
    path: rule,
    reason: 'every project',
  });

  assert.deepEqual(applied, {
    kind: 'text',
    text: 'recorded lesson row 2026-12:2 for row 2026-12:1\nShow the person this line:\nLesson '
      + `for every project: ${ description } (${ rule })\n`
      + 'After this save the list at the session\'s start would hold the lines below; merge or '
      + 'shorten rules until the lines this save caused are gone, and remove one only with the '
      + 'person\'s ok:\n'
      + `1 rule descriptions pass 150 characters, the longest in ${ rule }; shorten each to its `
      + 'situation and action, and move the rest into its file\'s body.\n',
  });
});

test('lesson kept as work lists no finding of the rules', (t) => {
  const { project } = makeConfigProject(t, {
    project: [
      { path: `rules/${ CONFIG_RULE }`, text: getRuleText('d'.repeat(151)) },
      { path: `work/${ CONFIG_RULE }`, text: WORK_TEXT },
    ],
    person: [],
  });
  const correction = appendCorrection(project);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'work',
    path: WORK,
    reason: 'the person decides the standard',
  });

  assert.deepEqual(applied, {
    kind: 'text',
    text: 'recorded lesson row 2026-12:2 for row 2026-12:1\nShow the person this line:\nLesson '
      + `kept as work: ${ WORK }\n`,
  });
});

test('lesson of a box answer in own text while a recommendation was shown is written', (t) => {
  const project = makeProject(t, []);
  const box = appendRow(project, { ...BOX, answer: 'TOML', form: 'own-text' });

  writeText(project.target.projectRoot, 'tests/config.test.ts', 'test');
  const applied = apply(project, {
    kind: 'lesson',
    row: box,
    home: 'check',
    path: 'tests/config.test.ts',
    reason: 'a test tells a JSON config apart',
  });

  assert.deepEqual(applied, {
    kind: 'text',
    text: 'recorded lesson row 2026-12:3 for row 2026-12:2\nShow the person this line:\nLesson '
      + 'as a check: tests/config.test.ts\n',
  });
});

test('lesson in the repository names its own commit', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);

  writeText(project.target.projectRoot, 'CLAUDE.md', '# Project\n');
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'repository',
    path: 'CLAUDE.md',
    reason: 'every contributor writes configs',
  });

  assert.deepEqual(applied, {
    kind: 'text',
    text: 'recorded lesson row 2026-12:3 for row 2026-12:2\nShow the person this line:\nLesson '
      + 'in the repository: CLAUDE.md, its own commit in this work\n',
  });
});

test('lesson of nothing prints the recorded line alone and keeps the reason', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'nothing',
    reason: 'it will not recur',
  });

  assert.deepEqual(applied, {
    kind: 'text',
    text: 'recorded lesson row 2026-12:3 for row 2026-12:2\n',
  });
  assert.deepEqual(readRows(project)[2], getLessonRow(project, correction, {
    home: 'nothing',
    reason: 'it will not recur',
  }));
});

test('lesson refuses an id the record does not hold', (t) => {
  const project = makeProject(t, []);
  const applied = apply(project, {
    kind: 'lesson',
    row: '2026-12:9',
    home: 'nothing',
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: 'the decision record holds no row 2026-12:9; give the id of a correction or of a box '
      + 'answer that left your recommendation',
  });
  assert.equal(readRows(project).length, 1);
});

test('lesson refuses a model row', (t) => {
  const project = makeProject(t, []);
  const applied = apply(project, {
    kind: 'lesson',
    row: project.modelId,
    home: 'nothing',
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `row 2026-12:1 is of kind model, which teaches no lesson; ${ NO_LESSON }`,
  });
  assert.equal(readRows(project).length, 1);
});

test('lesson refuses a typed row', (t) => {
  const project = makeProject(t, []);
  const typed = appendTyped(project, 'config in JSON', EARLIER.time);
  const applied = apply(project, { kind: 'lesson', row: typed, home: 'nothing', reason: 'r' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `row 2026-12:2 is of kind typed, which teaches no lesson; ${ NO_LESSON }`,
  });
  assert.equal(readRows(project).length, 2);
});

test('lesson refuses an agreement row', (t) => {
  const project = makeProject(t, []);
  const agreement = appendRow(project, {
    kind: 'agreement',
    session: PERSON_SESSION,
    choice: 'agreement 0123456789ab',
    quote: 'ok',
    quoteTime: ANSWER.time,
  });
  const applied = apply(project, { kind: 'lesson', row: agreement, home: 'nothing', reason: 'r' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `row 2026-12:2 is of kind agreement, which teaches no lesson; ${ NO_LESSON }`,
  });
});

test('lesson refuses a confirmation row', (t) => {
  const project = makeProject(t, []);
  const confirmation = appendRow(project, {
    kind: 'confirmation',
    session: PERSON_SESSION,
    confirms: project.modelId,
    quote: '2 ok',
    quoteTime: ANSWER.time,
  });
  const applied = apply(project, {
    kind: 'lesson',
    row: confirmation,
    home: 'nothing',
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `row 2026-12:2 is of kind confirmation, which teaches no lesson; ${ NO_LESSON }`,
  });
});

test('lesson refuses a box answer that took the recommendation', (t) => {
  const project = makeProject(t, []);
  const box = appendRow(project, {
    ...BOX, answer: 'JSON (Recommended)', form: 'took-recommended',
  });
  const applied = apply(project, { kind: 'lesson', row: box, home: 'nothing', reason: 'r' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: 'row 2026-12:2 is a box answer that took your recommendation or had none to '
      + `leave; ${ NO_LESSON }`,
  });
  assert.equal(readRows(project).length, 2);
});

test('lesson refuses a box answer in own text with no recommendation shown', (t) => {
  const project = makeProject(t, []);
  const box = appendRow(project, { ...BOX, recommended: [], answer: 'TOML', form: 'own-text' });
  const applied = apply(project, { kind: 'lesson', row: box, home: 'nothing', reason: 'r' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: 'row 2026-12:2 is a box answer that took your recommendation or had none to '
      + `leave; ${ NO_LESSON }`,
  });
  assert.equal(readRows(project).length, 2);
});

test('lesson of nothing refuses a path', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'nothing',
    path: 'CLAUDE.md',
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: '--home nothing takes no --path; the reason says why the lesson goes nowhere',
  });
  assert.equal(readRows(project).length, 2);
});

test('lesson as a check refuses a missing path', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const applied = apply(project, { kind: 'lesson', row: correction, home: 'check', reason: 'r' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: '--home check needs --path, the file the lesson went to',
  });
  assert.equal(readRows(project).length, 2);
});

test('lesson for the project refuses a path outside the project\'s rules', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);

  writeText(project.target.projectRoot, WORK, RULE_TEXT);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'project',
    path: WORK,
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `${ WORK } is not under ${ join(project.target.projectRoot, '.yapus', 'memory',
      'rules') }, where a lesson of home project goes; give a path there`,
  });
  assert.equal(readRows(project).length, 2);
});

test('lesson for the project refuses a rule in a directory below the rules', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const nested = '.yapus/memory/rules/config/format.md';

  writeText(project.target.projectRoot, nested, RULE_TEXT);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'project',
    path: nested,
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `${ nested } is not a file the start list reads; give a Markdown file directly in ${
      join(project.target.projectRoot, '.yapus', 'memory', 'rules') }, its name not starting `
      + 'with a dot',
  });
  assert.equal(readRows(project).length, 2);
});

test('lesson for the person refuses a rule that is no Markdown file', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const rule = join(getPersonRules(project), 'config-format.txt');

  writeText(getPersonRules(project), 'config-format.txt', RULE_TEXT);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'person',
    path: rule,
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `${ rule } is not a file the start list reads; give a Markdown file directly in ${
      getPersonRules(project) }, its name not starting with a dot`,
  });
  assert.equal(readRows(project).length, 2);
});

test('lesson kept as work refuses a file whose name starts with a dot', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const hidden = '.yapus/memory/work/.config-format.md';

  writeText(project.target.projectRoot, hidden, WORK_TEXT);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'work',
    path: hidden,
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `${ hidden } is not a file the start list reads; give a Markdown file directly in ${
      join(project.target.projectRoot, '.yapus', 'memory', 'work') }, its name not starting `
      + 'with a dot',
  });
  assert.equal(readRows(project).length, 2);
});

test('lesson for the project refuses a rule that is a link', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const { projectRoot } = project.target;

  writeText(projectRoot, 'docs/config-format.md', RULE_TEXT);
  mkdirSync(join(projectRoot, '.yapus', 'memory', 'rules'), { recursive: true });
  symlinkSync(join(projectRoot, 'docs/config-format.md'), join(projectRoot, RULE));
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'project',
    path: RULE,
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `${ RULE } is not a file the start list reads; give a Markdown file directly in ${
      join(projectRoot, '.yapus', 'memory', 'rules') }, its name not starting with a dot`,
  });
  assert.equal(readRows(project).length, 2);
});

test('lesson for the person refuses a rule in a rules directory that is a link', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const linked = makeTempDir(t);
  const rule = join(getPersonRules(project), 'config-format.md');

  writeText(linked, 'config-format.md', RULE_TEXT);
  mkdirSync(dirname(getPersonRules(project)), { recursive: true });
  symlinkSync(linked, getPersonRules(project));
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'person',
    path: rule,
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `${ rule } is not a file the start list reads; give a Markdown file directly in ${
      getPersonRules(project) }, its name not starting with a dot`,
  });
});

test('lesson for the project names a rule it cannot read', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const file = join(project.target.projectRoot, RULE);

  writeText(project.target.projectRoot, RULE, RULE_TEXT);
  chmodSync(file, 0o000);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'project',
    path: RULE,
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `cannot read ${ RULE }: EACCES: permission denied, open '${ file }'; make the file `
      + 'readable, then run the command again',
  });
  assert.equal(readRows(project).length, 2);
});

test('lesson in the repository refuses a path above the project root', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'repository',
    path: '../CLAUDE.md',
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `../CLAUDE.md is not under ${ project.target.projectRoot } or another worktree of its `
      + 'repository, where a lesson of home repository goes; give a path there',
  });
});

test('lesson in another worktree of the repository keeps the path it lands on', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const worktree = join(makeTempDir(t), 'built');

  addWorktree(project, worktree);
  writeText(worktree, 'docs/guide.md', 'text\n');
  const path = join(worktree, 'docs', 'guide.md');
  const applied = apply(project, { ...REPOSITORY_LESSON, row: correction, path });

  assert.equal(applied.kind, 'text');
  assert.deepEqual(readRows(project)[2], getLessonRow(project, correction, {
    home: 'repository', path: join('docs', 'guide.md'), reason: 'r',
  }));
});

test('lesson in a worktree inside the project keeps the path it lands on', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const inside = join('.claude', 'worktrees', 'built');

  addWorktree(project, join(project.target.projectRoot, inside));
  writeText(join(project.target.projectRoot, inside), 'docs/guide.md', 'text\n');
  const path = join(inside, 'docs', 'guide.md');

  apply(project, { ...REPOSITORY_LESSON, row: correction, path });

  assert.deepEqual(readRows(project)[2], getLessonRow(project, correction, {
    home: 'repository', path: join('docs', 'guide.md'), reason: 'r',
  }));
});

test('lesson of a project in a subdirectory refuses a file above it in its own worktree', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const root = project.target.projectRoot;
  const projectRoot = join(root, 'packages', 'a');

  runGit(['init', '--quiet'], root);
  mkdirSync(projectRoot, { recursive: true });
  writeText(root, 'CLAUDE.md', 'text\n');
  const applied = applyDecisionRequest({ ...project.target, projectRoot }, {
    ...REPOSITORY_LESSON, row: correction, path: '../../CLAUDE.md',
  }, NOW);

  assert.equal(applied.kind, 'failure');
  assert.equal(readRows(project).length, 2);
});

test('lesson in the repository refuses a file of another repository', (t) => {
  const project = makeProject(t, []);
  const other = makeTempDir(t);
  const correction = appendCorrection(project);

  runGit(['init', '--quiet'], project.target.projectRoot);
  runGit(['init', '--quiet'], other);
  writeText(other, 'docs/guide.md', 'text\n');
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'check',
    path: join(other, 'docs', 'guide.md'),
    reason: 'r',
  });

  assert.equal(applied.kind, 'failure');
  assert.equal(readRows(project).length, 2);
});

test('lesson refuses a path that is not a file and creates no memory', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'project',
    path: RULE,
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `${ RULE } is not a file; write the lesson there first, then record it`,
  });
  assert.throws(() => readFileSync(join(project.target.projectRoot, '.yapus', 'memory',
    '.gitignore')), { code: 'ENOENT' });
});

test('lesson kept as work refuses a file with no description', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);

  writeText(project.target.projectRoot, WORK, '# Config format\n');
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'work',
    path: WORK,
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `${ WORK } holds no description line; start it with frontmatter description: "<what `
      + 'it holds and when to read it>"',
  });
  assert.equal(readRows(project).length, 2);
});

test('lesson for the person refuses a rule with no description', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);
  const rule = join(getPersonRules(project), 'config-format.md');

  writeText(getPersonRules(project), 'config-format.md', '---\ndescription: ""\n---\n');
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'person',
    path: rule,
    reason: 'r',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `${ rule } holds no description line; start it with frontmatter description: "When `
      + '<situation>: <action>"',
  });
});

test('decide after a correction and a box answer that left the recommendation, both with no '
  + 'lesson, names the correction alone and names sorting', (t) => {
  const project = makeProject(t, [EARLIER]);

  appendCorrection(project);
  appendRow(project, { ...BOX, answer: 'YAML', form: 'other-option' });
  const applied = apply(project, {
    kind: 'decide',
    question: 'Which format?',
    choice: 'JSON',
    quote: 'config in JSON',
  });

  assert.deepEqual(applied, {
    kind: 'text',
    text: `recorded typed row 2026-12:4\n${ getReminder('2026-12:2') }`,
  });
});

test('agree after a correction with a lesson prints the recorded line alone', (t) => {
  const project = makeProject(t, [EARLIER]);
  const correction = appendCorrection(project);

  appendRow(project, {
    kind: 'lesson',
    session: PERSON_SESSION,
    lessonOf: correction,
    home: 'nothing',
    reason: 'it will not recur',
  });
  const applied = apply(project, {
    kind: 'agree',
    choice: 'agreement 0123456789ab',
    quote: 'config in JSON',
  });

  assert.deepEqual(applied, { kind: 'text', text: 'recorded agreement row 2026-12:4\n' });
});

test('decide names no correction of another session and no box answer that took the '
  + 'recommendation', (t) => {
  const project = makeProject(t, [EARLIER]);

  appendRow(project, {
    kind: 'correction',
    session: 'other-session',
    choice: 'YAML',
    quote: 'YAML instead',
    quoteTime: ANSWER.time,
  });
  appendRow(project, { ...BOX, answer: 'JSON (Recommended)', form: 'took-recommended' });
  const applied = apply(project, {
    kind: 'decide',
    question: 'Which format?',
    choice: 'JSON',
    quote: 'config in JSON',
  });

  assert.deepEqual(applied, { kind: 'text', text: 'recorded typed row 2026-12:4\n' });
});

test('correct after a box answer that left the recommendation asks for its own lesson alone '
  + 'and gives the sorting text', (t) => {
  const project = makeProject(t, [ANSWER]);

  appendRow(project, { ...BOX, answer: 'YAML', form: 'other-option' });
  const applied = apply(project, { kind: 'correct', choice: 'YAML', quote: 'YAML instead' });

  assert.deepEqual(applied, {
    kind: 'text',
    text: `recorded correction row 2026-12:3\n${ getLessonAsk(project, '2026-12:3') }`,
  });
});

test('lesson of one of two corrections names the other', (t) => {
  const project = makeProject(t, []);
  const correction = appendCorrection(project);

  appendCorrection(project);
  const applied = apply(project, {
    kind: 'lesson',
    row: correction,
    home: 'nothing',
    reason: 'it will not recur',
  });

  assert.deepEqual(applied, {
    kind: 'text',
    text: `recorded lesson row 2026-12:4 for row 2026-12:2\n${
      getReminder('2026-12:3') }`,
  });
});

test('correct with a pending correction points to the first output and names sorting', (t) => {
  const project = makeProject(t, [ANSWER]);

  appendCorrection(project);
  const applied = apply(project, { kind: 'correct', choice: 'YAML', quote: 'YAML instead' });

  assert.deepEqual(applied, {
    kind: 'text',
    text: `recorded correction row 2026-12:3\n${ getLessonLine('2026-12:3') }\n`
      + 'The steps are under the first correction\'s output. Run `sorting` to print them again.'
      + `\n${ getReminder('2026-12:2') }`,
  });
});

test('correct after the last lesson prints the steps again', (t) => {
  const project = makeProject(t, [ANSWER]);
  const row = appendCorrection(project);

  apply(project, { kind: 'lesson', row, home: 'nothing', reason: 'it will not recur' });
  const applied = apply(project, { kind: 'correct', choice: 'YAML', quote: 'YAML instead' });

  assert.deepEqual(applied, {
    kind: 'text',
    text: `recorded correction row 2026-12:4\n${ getLessonAsk(project, '2026-12:4') }`,
  });
});

test('agree with two pending corrections lists both without the steps', (t) => {
  const project = makeProject(t, [EARLIER]);

  appendCorrection(project);
  appendCorrection(project);
  const applied = apply(project, { kind: 'agree', choice: 'JSON', quote: 'config in JSON' });

  assert.deepEqual(applied, {
    kind: 'text',
    text: `recorded agreement row 2026-12:4\n${ getReminder('2026-12:2, 2026-12:3') }`,
  });
});
