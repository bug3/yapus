import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getStartText,
  PROCEDURE_PATH,
  type StartTarget,
} from '../../../../../../hooks/claude/contextus/discussion/start/get-start-text.ts';
import {
  SESSION_RECORD,
} from '../../../../../../hooks/claude/shared/decisions/store/get-session-record-path.ts';
import { HYBRID } from '../../../../../../hooks/shared/settings/hybrid/read-hybrid.ts';
import { MODE } from '../../../../../../hooks/shared/settings/read-mode.ts';
import {
  getSettingPath,
  type Leaf,
} from '../../../../../../hooks/shared/settings/resolve-setting.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const TEMPLATE = readFileSync(PROCEDURE_PATH, 'utf8').trimEnd();
// The kind lines of the plan's point kinds, in their order.
const KIND_LINES: readonly string[] = [
  '- finish: Where the work ends and what shows it: each finish line with its evidence, a '
    + 'command or what the person will see.',
  '- out: What stays out of the work, and the paths it leaves alone.',
  '- landing: Where the change ends: on this machine, pushed, in a pull request or merged.',
  '- reviews: The reviews of the whole change before it ends, and who reads their findings.',
  '- texts: Approval of texts people read, such as product text or a README, and when it is given.',
  '- names: Names the person will type or see that the work adds: commands, their words, '
    + 'files they write.',
  '- money: Steps that spend money, such as paid runs, and how many are approved.',
  '- irreversible: Steps that cannot be undone, such as a delete outside git, and the backup '
    + 'each gets.',
  '- decisions: Decisions the person keeps: architecture, authentication, data migration, '
    + 'the shape of a public interface, a dependency or technology choice.',
  '- tradeoffs: What gives way when two aims of the work conflict.',
  '- measurements: What to do on each outcome of a measurement the work turns on.',
  '- rigor: The rigor of the work: its depth, the tests and reviews it needs, what counts as done.',
  '- return: When the person returns, and what they want to find then.',
];
const SESSION_ID = '0f3c2a9e-6b1d-4c7a-9e2f-5d8b1a7c3e40';
const PROJECT_ROOT = '/home/person/work/app';
const RECORD_DIRECTORY = '/home/person/.claude/.yapus/decisions';
const NOT_RECORDED = 'The person\'s ok cannot be recorded; the check passes with the ok not '
  + 'checked, and you tell the person so.';
const MODE_OFF = 'orchestra is off in this session: a line the person types while it is off is '
  + 'not logged, and `agree` cannot quote it. Ask the person to type `/orchestra:switch on` '
  + 'before their ok.';

function makeTarget(t: TestContext): StartTarget {
  return { dataDir: makeTempDir(t), sessionId: SESSION_ID, projectRoot: PROJECT_ROOT };
}

function writeSessionFile(dataDir: string, leaf: Leaf, text: string): void {
  const path = getSettingPath(dataDir, leaf, SESSION_ID);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function writeRecordFile(dataDir: string, recordDirectory: string): void {
  writeSessionFile(dataDir, SESSION_RECORD, `${ JSON.stringify({ recordDirectory }) }\n`);
}

function getRecordPath(dataDir: string): string {
  return join(dataDir, 'sessions', SESSION_ID, 'memento', 'record.json');
}

function formatAgreeLine(target: StartTarget): string {
  return `Record the ok with \`bash ${ RUN_SH } claude/memento/decisions/record ${
    RECORD_DIRECTORY } ${ target.dataDir } ${ SESSION_ID } ${ PROJECT_ROOT } agree --choice `
    + '<c> --quote <line>`, the quote copied from the person\'s line as typed.';
}

// The procedure with its placeholders filled as the plan's Texts section
// gives them.
function fill(record: string, recordArgument: string): string {
  const check = `\`bash ${ RUN_SH } claude/contextus/discussion/check ${ PROJECT_ROOT } ${
    recordArgument } <topic>\``;
  const kinds = KIND_LINES.join('\n');

  return TEMPLATE
    .replace('{hybrid}', '')
    .replace('{record}', () => record)
    .replace('{check}', () => check)
    .replace('{kinds}', () => kinds);
}

function getText(target: StartTarget): string {
  const start = getStartText(target);

  assert.equal(start.kind, 'text');

  return start.text;
}

test('gives the agree line and the check line with the directory the session file names', (t) => {
  const target = makeTarget(t);

  writeRecordFile(target.dataDir, RECORD_DIRECTORY);

  assert.deepEqual(getStartText(target), {
    kind: 'text',
    text: fill(formatAgreeLine(target), RECORD_DIRECTORY),
  });
});

test('adds the hybrid lines once at the end of step 2 in hybrid mode', (t) => {
  const target = makeTarget(t);
  const lines = readFileSync(join(HOOKS, 'claude/shared/hybrid/places/discussion.md'), 'utf8');

  writeRecordFile(target.dataDir, RECORD_DIRECTORY);
  writeSessionFile(target.dataDir, HYBRID, 'on');

  const procedure = fill(formatAgreeLine(target), RECORD_DIRECTORY);

  assert.equal(getText(target), procedure.replace('\n3. ', () => ` ${ lines }3. `));
});

test('puts the mode-off warning before the agree line in a session switched off', (t) => {
  const target = makeTarget(t);

  writeRecordFile(target.dataDir, RECORD_DIRECTORY);
  writeSessionFile(target.dataDir, MODE, 'off');

  assert.equal(
    getText(target),
    fill(`${ MODE_OFF }\n\n${ formatAgreeLine(target) }`, RECORD_DIRECTORY),
  );
});

test('gives the agree line alone in a session switched on', (t) => {
  const target = makeTarget(t);

  writeRecordFile(target.dataDir, RECORD_DIRECTORY);
  writeSessionFile(target.dataDir, MODE, 'on');

  assert.equal(getText(target), fill(formatAgreeLine(target), RECORD_DIRECTORY));
});

test('says the ok cannot be recorded and gives an empty record argument with no file', (t) => {
  const target = makeTarget(t);
  const record = 'This session has no decision record directory: '
    + `\`${ getRecordPath(target.dataDir) }\` does not exist. The decision record's session `
    + 'start writes it; it is missing when, for example, the configuration directory is not '
    + 'set or not absolute, the session was started by an older version, or the session start '
    + `failed before or during its write, and nothing here tells which. ${ NOT_RECORDED }`;

  assert.equal(getText(target), fill(record, '\'\''));
});

test('gives the missing variant, not the mode-off warning, with no file in a session off', (t) => {
  const target = makeTarget(t);

  writeSessionFile(target.dataDir, MODE, 'off');

  const text = getText(target);

  assert.match(text, /^This session has no decision record directory: /mu);
  assert.ok(!text.includes(MODE_OFF));
});

for (const [name, content, detail] of [
  ['not JSON', '{', 'the file is not JSON'],
  [
    'a relative directory',
    '{"recordDirectory":"decisions"}',
    'the file names no absolute recordDirectory',
  ],
  [
    'a directory with a line break',
    JSON.stringify({ recordDirectory: '/home/person/.claude\n/decisions' }),
    'the file names a directory with a line break',
  ],
] as const) {
  test(`says why the directory cannot be read from a session file with ${ name }`, (t) => {
    const target = makeTarget(t);
    const path = getRecordPath(target.dataDir);

    writeSessionFile(target.dataDir, SESSION_RECORD, content);

    const record = `The decision record's directory cannot be read from \`${ path }\`: ${
      detail }. ${ NOT_RECORDED }`;

    assert.equal(getText(target), fill(record, '\'\''));
  });
}

test('says why the directory cannot be read when the session file is a directory', (t) => {
  const target = makeTarget(t);
  const path = getRecordPath(target.dataDir);

  mkdirSync(path, { recursive: true });

  const text = getText(target);

  assert.ok(text.includes(
    `The decision record's directory cannot be read from \`${ path }\`: EISDIR: `,
  ));
  assert.ok(text.includes(`claude/contextus/discussion/check ${ PROJECT_ROOT } '' <topic>\``));
});

test('gives a kind line for every point kind under its heading', (t) => {
  const text = getText(makeTarget(t));
  const lines = text.slice(text.indexOf('\n## Point kinds\n')).split('\n').slice(3);

  assert.deepEqual(lines, KIND_LINES);
});

test('quotes a project path with a space and keeps a placeholder or a $ inside it', (t) => {
  const projectRoot = '/home/person/my {kinds} $&';
  const text = getText({ ...makeTarget(t), projectRoot });

  assert.ok(text.includes(`claude/contextus/discussion/check '${ projectRoot }' '' <topic>\``));
  assert.equal(text.split('{kinds}').length, 2);
});

for (const [name, change] of [
  ['the data dir', { dataDir: '/data\n/other' }],
  ['the project directory', { projectRoot: '/work\u2028/other' }],
] as const) {
  test(`gives no text when ${ name } holds a line break`, (t) => {
    assert.deepEqual(getStartText({ ...makeTarget(t), ...change }), {
      kind: 'failure',
      detail: `${ name } holds a line break`,
    });
  });
}

test('holds each placeholder once', () => {
  assert.deepEqual(
    [TEMPLATE.split('{record}').length, TEMPLATE.split('{check}').length,
      TEMPLATE.split('{kinds}').length],
    [2, 2, 2],
  );
});
