import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  parseAgreement,
} from '../../../../../../hooks/claude/delegator/discussion/check/parse-agreement.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const PROGRAM = 'claude/delegator/discussion/check';
const SUBPROCESS_TIMEOUT_MS = 10000;
const MONTH = '2026-12';
const TOPIC = 'autonomous-work_discussion';
const OK_ROW = '2026-12:1';
const USAGE = 'yapus delegator discussion check: usage: delegator discussion check <projectRoot> '
  + '<recordDirectory> <topic>; give an absolute project path, an absolute record directory or '
  + 'an empty word when the session has none, and a topic of lowercase words, a hyphen between '
  + 'the words of a field and an underscore between fields, and nothing else\n';
const NO_RECORD = 'ok not checked: this session has no decision record directory';
const FINISH = '- P1. finish, settled: the check passes; evidence: npm test; source: the person';
const OTHER_POINTS: readonly string[] = [
  '- P2. out, settled: the README stays; source: the person',
  '- P3. landing, settled: on this machine; source: the person',
  '- P4. reviews, deferred: a review of the whole change; rule: the person on return',
  '- P5. texts, not arising: the work adds no text people read',
  '- P6. names, settled: the command settle; source: record row 2026-12:3',
  '- P7. money, not arising: no paid step',
  '- P8. irreversible, not arising: nothing is deleted',
  '- P9. decisions, not arising: no architecture changes',
  '- P10. tradeoffs, not arising: one aim',
  '- P11. measurements, not arising: nothing is measured',
  '- P12. rigor, settled: deep work with a review; source: the person',
  '- P13. return, settled: tomorrow, the change on its branch; source: the person',
];
const POINTS: readonly string[] = [FINISH, ...OTHER_POINTS];
const OK: readonly string[] = ['## Ok', '', `- Row ${ OK_ROW }`];

interface Project {
  readonly projectRoot: string;
  readonly recordDirectory: string;
  readonly agreementPath: string;
}

function agreementText(points: readonly string[], ok: readonly string[] = OK): string {
  return ['## Work', '', 'Add a check.', '', '## Points', '', ...points, '', ...ok, ''].join('\n');
}

// A project whose topic in MONTH holds the agreement text, and an empty
// record directory beside it.
function makeProject(t: TestContext, text: string): Project {
  const projectRoot = makeTempDir(t);
  const topicDirectory = join(projectRoot, '.yapus', 'plans', MONTH, TOPIC);
  const agreementPath = join(topicDirectory, 'agreement.md');
  const recordDirectory = join(makeTempDir(t), 'decisions');

  mkdirSync(topicDirectory, { recursive: true });
  mkdirSync(recordDirectory);
  writeFileSync(agreementPath, text);

  return { projectRoot, recordDirectory, agreementPath };
}

function writeOkRow(recordDirectory: string, choice: string): void {
  const row = {
    id: OK_ROW,
    n: 1,
    time: '2026-12-03T05:00:00.000Z',
    project: '/project',
    session: 'session',
    kind: 'typed',
    question: 'Is the agreement right?',
    choice,
    quote: 'ok',
    quoteTime: '2026-12-03T04:59:00.000Z',
  };

  writeFileSync(join(recordDirectory, `${ MONTH }.jsonl`), `${ JSON.stringify(row) }\n`);
}

function runCheck(args: readonly string[]): SpawnSyncReturns<string> {
  return spawnSync(
    'bash',
    [RUN_SH, PROGRAM, ...args],
    { encoding: 'utf8', timeout: SUBPROCESS_TIMEOUT_MS },
  );
}

function outputOf(run: SpawnSyncReturns<string>): readonly unknown[] {
  return [run.status, run.stdout, run.stderr];
}

function getUtcMonth(): string {
  return new Date().toISOString().slice(0, 'YYYY-MM'.length);
}

// The line naming where the agreement of TOPIC goes in month.
function missingLine(projectRoot: string, month: string): string {
  const path = join(projectRoot, '.yapus', 'plans', month, TOPIC, 'agreement.md');

  return `${ path }: no agreement here yet; write it in the form the procedure gives and run the `
    + 'check again\n';
}

test('passes an agreement of every kind with a typed ok of its choice', (t) => {
  const text = agreementText(POINTS);
  const project = makeProject(t, text);

  writeOkRow(project.recordDirectory, parseAgreement(text).okChoice);

  assert.deepEqual(
    outputOf(runCheck([project.projectRoot, project.recordDirectory, TOPIC])),
    [0, `settled: ${ project.agreementPath }: 13 points, ok row ${ OK_ROW }\n`, ''],
  );
});

test('fails an ok row of another choice on its ok line', (t) => {
  const text = agreementText(POINTS);
  const project = makeProject(t, text);
  const { okChoice } = parseAgreement(text);

  writeOkRow(project.recordDirectory, 'agreement 000000000000');

  assert.deepEqual(outputOf(runCheck([project.projectRoot, project.recordDirectory, TOPIC])), [
    2,
    '',
    `${ project.agreementPath }:23: row ${ OK_ROW } records the choice agreement 000000000000, `
      + `not ${ okChoice }: the text changed after the ok; ask for the ok again\n`,
  ]);
});

test('writes a line break and an escape of a recorded choice as code points', (t) => {
  const text = agreementText(POINTS);
  const project = makeProject(t, text);
  const { okChoice } = parseAgreement(text);

  writeOkRow(project.recordDirectory, 'yes\n\u001b[31mno');

  assert.deepEqual(outputOf(runCheck([project.projectRoot, project.recordDirectory, TOPIC])), [
    2,
    '',
    `${ project.agreementPath }:23: row ${ OK_ROW } records the choice yes<U+000A><U+001B>[31mno, `
      + `not ${ okChoice }: the text changed after the ok; ask for the ok again\n`,
  ]);
});

test('passes with the ok not checked for an empty record argument', (t) => {
  const project = makeProject(t, agreementText(POINTS, []));

  assert.deepEqual(
    outputOf(runCheck([project.projectRoot, '', TOPIC])),
    [0, `settled: ${ project.agreementPath }: 13 points, ${ NO_RECORD }\n`, ''],
  );
});

test('passes with the ok not checked for a record directory it cannot read', (t) => {
  const project = makeProject(t, agreementText(POINTS));
  const recordFile = join(project.recordDirectory, 'not-a-directory');

  writeFileSync(recordFile, 'a file\n');

  assert.deepEqual(outputOf(runCheck([project.projectRoot, recordFile, TOPIC])), [
    0,
    `settled: ${ project.agreementPath }: 13 points, ok not checked: cannot read the decision `
      + `record ${ recordFile }: ENOTDIR: not a directory, scandir '${ recordFile }'\n`,
    '',
  ]);
});

// The points of every kind but money, P1 without its evidence.
test('fails with each problem by its path and line on stderr', (t) => {
  const project = makeProject(t, agreementText([
    '- P1. finish, settled: the check passes; source: the person',
    ...OTHER_POINTS.slice(0, 5),
    ...OTHER_POINTS.slice(6),
  ]));

  assert.deepEqual(outputOf(runCheck([project.projectRoot, '', TOPIC])), [
    2,
    '',
    `${ project.agreementPath }:7: settled point P1 of the kind finish names no evidence: put `
      + '; evidence: <the command, or what the person will see> before its source\n'
      + `${ project.agreementPath }: no point of the kind money: settle it, defer it or mark `
      + 'it not arising\n',
  ]);
});

// The program reads the clock between the test's two readings, so its month is
// the one before the run or the one after it, which differ only when the run
// crosses a month boundary.
test('fails naming the path under the current UTC month for a topic no month holds', (t) => {
  const projectRoot = makeTempDir(t);
  const monthBefore = getUtcMonth();
  const run = runCheck([projectRoot, '', TOPIC]);
  const monthAfter = getUtcMonth();

  assert.deepEqual([run.status, run.stdout], [2, '']);
  assert.ok(
    [missingLine(projectRoot, monthBefore), missingLine(projectRoot, monthAfter)]
      .includes(run.stderr),
    `unexpected stderr ${ JSON.stringify(run.stderr) }`,
  );
});

test('fails with the usage for a topic outside the name form', (t) => {
  assert.deepEqual(outputOf(runCheck([makeTempDir(t), '', 'Discussion Topic'])), [2, '', USAGE]);
});

test('fails with the usage for a relative project path', () => {
  assert.deepEqual(outputOf(runCheck(['project', '', TOPIC])), [2, '', USAGE]);
});

test('fails with the usage for a relative record directory', (t) => {
  assert.deepEqual(outputOf(runCheck([makeTempDir(t), 'decisions', TOPIC])), [2, '', USAGE]);
});

test('fails with the usage for two arguments', (t) => {
  assert.deepEqual(outputOf(runCheck([makeTempDir(t), TOPIC])), [2, '', USAGE]);
});

test('fails with the usage for four arguments', (t) => {
  assert.deepEqual(outputOf(runCheck([makeTempDir(t), '', TOPIC, 'extra'])), [2, '', USAGE]);
});
