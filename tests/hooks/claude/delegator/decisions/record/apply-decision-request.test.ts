import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  addRunToIndex,
} from '../../../../../../hooks/claude/delegator/afk/run-index/read-run-index.ts';
import {
  getRunDirectory,
  getRunId,
  RUN_FILES,
} from '../../../../../../hooks/claude/delegator/afk/state/get-run-directory.ts';
import {
  getRunIndexPath,
} from '../../../../../../hooks/claude/delegator/afk/state/get-run-state-path.ts';
import {
  type Applied,
  applyDecisionRequest,
  type DecisionTarget,
} from '../../../../../../hooks/claude/delegator/decisions/record/apply-decision-request.ts';
import type {
  RunPlace,
} from '../../../../../../hooks/claude/delegator/decisions/record/find-run-decision.ts';
import type {
  DecisionRequest,
} from '../../../../../../hooks/claude/delegator/decisions/record/parse-decision-args.ts';
import type {
  DecisionRecordRow,
} from '../../../../../../hooks/claude/delegator/decisions/store/decision-row-kinds.ts';
import {
  appendDecisionRow,
} from '../../../../../../hooks/claude/delegator/decisions/store/append-decision-row.ts';
import {
  readDecisionRows,
} from '../../../../../../hooks/claude/delegator/decisions/store/read-decision-rows.ts';
import type {
  LoggedPrompt,
} from '../../../../../../hooks/claude/delegator/recall/format-recall.ts';
import {
  getSessionPath,
} from '../../../../../../hooks/claude/delegator/sessions/get-session-path.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeDecisionRecord } from '../helpers/make-decision-record.ts';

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
// a proposal for every project, one for the project, a revision and a
// decision the person's record holds no model row of.
const RUN_ROWS = [
  { n: 1, time: '2026-12-01T10:01:00.000Z', kind: 'question', text: 'Which format?' },
  { n: 2, time: '2026-12-01T10:02:00.000Z', kind: 'decision', choice: 'JSON' },
  { n: 3, time: '2026-12-01T10:03:00.000Z', kind: 'proposal', scope: 'all' },
  { n: 4, time: '2026-12-01T10:04:00.000Z', kind: 'proposal', scope: 'project' },
  { n: 5, time: '2026-12-01T10:05:00.000Z', kind: 'revision', hash: 'h', reason: 'r' },
  { n: 6, time: '2026-12-01T10:06:00.000Z', kind: 'decision', choice: 'tabs' },
] as const;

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
    run: basename(runDirectory),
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
  const path = getSessionPath(projectRoot, sessionId, EARLIER.time);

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
  return join(dirname(project.target.recordDirectory), 'memory', 'rules');
}

function getNoProjectRules(project: Project): string {
  return `since this project has no ${
    join(project.target.projectRoot, '.yapus', 'memory', 'rules') }`;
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

test('decide writes a typed row with the quoted line\'s time and asks for a rule', (t) => {
  const project = makeProject(t, [EARLIER, ANSWER]);
  const applied = apply(project, {
    kind: 'decide',
    question: 'Which format?',
    choice: 'JSON',
    quote: 'config in JSON',
  });

  assert.deepEqual(applied, {
    kind: 'text',
    text: 'recorded typed row 2026-12:2\nPropose a rule from this to the person now, for every '
      + `project in ${ getPersonRules(project) }, ${ getNoProjectRules(project) }, and write it `
      + 'there when the person accepts.\n',
  });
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

test('correct offers the project\'s rules beside the person\'s where it has some', (t) => {
  const project = makeProject(t, [EARLIER, ANSWER]);
  const projectRules = join(project.target.projectRoot, '.yapus', 'memory', 'rules');

  mkdirSync(projectRules, { recursive: true });
  const applied = apply(project, { kind: 'correct', choice: 'YAML', quote: 'YAML instead' });

  assert.deepEqual(applied, {
    kind: 'text',
    text: 'recorded correction row 2026-12:2\nPropose a rule from this to the person now, for '
      + `this project in ${ projectRules } or for every project in ${ getPersonRules(project) }; `
      + 'say which you propose, and write it there when the person accepts.\n',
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

test('correct of a row number writes a correction of its model row and asks for a rule', (t) => {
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
      + `${ project.run }\nPropose a rule from this to the person now, for every project in `
      + `${ getPersonRules(project) }, ${ getNoProjectRules(project) }, and write it there when `
      + 'the person accepts.\n',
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
    detail: `there is no row 2 of run ${ basename(later) }; give the number the report shows`,
  });
});

test('confirm refuses a run directory name the run index does not hold', (t) => {
  const project = makeProject(t, [ANSWER]);
  const applied = apply(project, {
    kind: 'confirm-run',
    row: 2,
    quote: '2 ok',
    run: '01T09-00-00Z_gone',
  });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: 'the run index holds no afk run 01T09-00-00Z_gone of this project; name the run by '
      + `its directory under ${ join(project.target.projectRoot, '.yapus', 'afk') }`,
  });
});

test('confirm of a proposal for every project names the person\'s rules directory', (t) => {
  const project = makeProject(t, [ANSWER]);
  const applied = apply(project, { kind: 'confirm-run', row: 3, quote: '2 ok' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `row 3 of run ${ project.run } is a rule proposal; when the person accepts it, write `
      + `the rule as a file in ${ getPersonRules(project) }`,
  });
  assert.equal(readRows(project).length, 1);
});

test('confirm of a proposal for the project names the project\'s rules directory', (t) => {
  const project = makeProject(t, [ANSWER]);
  const applied = apply(project, { kind: 'confirm-run', row: 4, quote: '2 ok' });

  assert.deepEqual(applied, {
    kind: 'failure',
    detail: `row 4 of run ${ project.run } is a rule proposal; when the person accepts it, write `
      + `the rule as a file in ${ join(project.target.projectRoot, '.yapus', 'memory', 'rules') }`,
  });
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
