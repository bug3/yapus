import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  type Context,
  getContext,
  type Input,
  MAX_CHARACTERS,
} from '../../../../../../hooks/claude/delegator/decisions/start/get-context.ts';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeMemoryProject } from '../../../../../helpers/memory/make-memory-project.ts';

const NO_STATE = 'no state directory: CLAUDE_PLUGIN_DATA is not set, or neither '
  + 'CLAUDE_CONFIG_DIR nor HOME is';

const RUN_SH = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks', 'run.sh');
const SESSION_ID = '0f3c2a9e-6b1d-4c7a-9e2f-5d8b1a7c3e40';
const CONFIG_DIRECTORY = '/home/person/.claude';
const RECORD_DIRECTORY = '/home/person/.claude/.yapus/decisions';
const DATA_DIR = '/home/person/.claude/plugins/data/delegator-yapus';
const PERSON_RULES = '/home/person/.claude/.yapus/memory/rules';
const TEXT_HEAD = 'Decision record: a hook writes each question box the person answers to'
  + ' their record. When you recommend an option, end its label with "(Recommended)" in any'
  + ' language.';
const TEXT_TAIL = [
  '- `decide --question <q> --choice <c> --quote <line>`: a decision the person typed;',
  '- `correct --choice <c> --quote <line> [--question <q>] [--corrects <id>]`: a correction'
  + ' of you or of an earlier decision;',
  '- `confirm <n> --quote <line>`: "<n> ok" to an /afk report;',
  '- `correct <n> --choice <c> --quote <line>`: "<n> -> <c>" to it.',
  '<n> is a row of this session\'s last run, else of the project\'s; for the report of another'
  + ' run, add `--run <the report\'s run directory name>`. "<n> ok" to a proposed rule: write'
  + ' the rule file.',
];
const NOT_ABSOLUTE = 'CLAUDE_PROJECT_DIR is not an absolute path';
const RULE_FORM = 'A rule file holds `description: "<the rule and its situation>"` in its'
  + ' front matter.';

for (const source of ['startup', 'resume', 'clear', 'compact']) {
  test(`names the command, the marker and both rule directories at ${ source }`, (t) => {
    const projectRoot = makeRulesProject(t);

    assert.deepEqual(
      getContext(makeInput({ projectRoot, stdinText: makeStart(source) })),
      makeOutput(projectRoot, getBothRules(projectRoot)),
    );
  });
}

test('names the person\'s rules alone in a project with no .yapus/memory', (t) => {
  const projectRoot = makeTempDir(t);

  assert.deepEqual(
    getContext(makeInput({ projectRoot })),
    makeOutput(projectRoot, getPersonRulesOnly(projectRoot)),
  );
});

test('names the person\'s rules alone where .yapus/memory holds no rules directory', (t) => {
  const projectRoot = makeMemoryProject(t, []);

  assert.deepEqual(
    getContext(makeInput({ projectRoot })),
    makeOutput(projectRoot, getPersonRulesOnly(projectRoot)),
  );
});

test('reads a rules path that is a file as no rules directory', (t) => {
  const projectRoot = makeMemoryProject(t, []);

  writeFileSync(join(projectRoot, '.yapus', 'memory', 'rules'), '');

  assert.deepEqual(
    getContext(makeInput({ projectRoot })),
    makeOutput(projectRoot, getPersonRulesOnly(projectRoot)),
  );
});

test('reads a rules path that is a link to a directory as no rules directory', (t) => {
  const projectRoot = makeMemoryProject(t, []);

  symlinkSync(
    join(makeRulesProject(t), '.yapus', 'memory', 'rules'),
    join(projectRoot, '.yapus', 'memory', 'rules'),
  );

  assert.deepEqual(
    getContext(makeInput({ projectRoot })),
    makeOutput(projectRoot, getPersonRulesOnly(projectRoot)),
  );
});

test('quotes a directory the shell would split', (t) => {
  const projectRoot = join(makeTempDir(t), 'my app');

  mkdirSync(projectRoot);

  assert.match(
    getAdditionalContext(getContext(makeInput({ projectRoot }))),
    new RegExp(`${ SESSION_ID } '${ escapeRegExp(projectRoot) }'\``, 'u'),
  );
});

// The cap counts the template alone, so directories that fill in past it
// still give the whole text.
test('gives the whole text when the directories fill it past its cap', (t) => {
  const projectRoot = join(makeRulesProject(t), 'p'.repeat(200));
  const dataDir = `/${ 'd'.repeat(MAX_CHARACTERS) }`;

  mkdirSync(projectRoot);

  const additionalContext = getAdditionalContext(getContext(makeInput({ projectRoot, dataDir })));

  assert.ok(additionalContext.length > MAX_CHARACTERS, String(additionalContext.length));
  assert.ok(additionalContext.includes(` ${ dataDir } `));
  assert.ok(additionalContext.endsWith(RULE_FORM));
});

test('is silent in a session switched off', (t) => {
  assert.deepEqual(
    getContext(makeInput({ projectRoot: makeTempDir(t), isOff: true })),
    { kind: 'silence' },
  );
});

const failures: readonly (readonly [string, Partial<Input>, string])[] = [
  ['stdin that is not JSON', { stdinText: '{' }, 'stdin is not JSON'],
  ['no data directory', { dataDir: undefined }, NO_STATE],
  ['an empty data directory', { dataDir: '' }, NO_STATE],
  ['no project root', { projectRoot: undefined }, NOT_ABSOLUTE],
  ['a relative project root', { projectRoot: 'app' }, NOT_ABSOLUTE],
  [
    'a data directory with a line break',
    { dataDir: '/d\re' },
    'the state directory holds a line break',
  ],
  [
    'a project root with a line break',
    { projectRoot: '/a\nb' },
    'CLAUDE_PROJECT_DIR holds a line break',
  ],
  [
    'a configuration directory with a line break',
    { configDirectory: '/c\u2028d', recordDirectory: '/c\u2028d/.yapus/decisions' },
    'the configuration directory holds a line break',
  ],
  [
    'no configuration directory',
    { configDirectory: undefined, recordDirectory: undefined },
    'the configuration directory, CLAUDE_CONFIG_DIR or else .claude under HOME, is not set or '
      + 'not an absolute path',
  ],
];

for (const [name, change, detail] of failures) {
  test(`fails with one line for ${ name }`, (t) => {
    assert.deepEqual(
      getContext({ ...makeInput({ projectRoot: makeTempDir(t) }), ...change }),
      { kind: 'failure', detail: `${ detail }; the decision record's start text is not given` },
    );
  });
}

function getBothRules(projectRoot: string): string {
  return `for this project in ${ getProjectRules(projectRoot) } or for every project in ${
    PERSON_RULES }; say which you propose`;
}

function getPersonRulesOnly(projectRoot: string): string {
  return `for every project in ${ PERSON_RULES }, since this project has no ${
    getProjectRules(projectRoot) }`;
}

function getProjectRules(projectRoot: string): string {
  return join(projectRoot, '.yapus', 'memory', 'rules');
}

function makeRulesProject(t: TestContext): string {
  return makeMemoryProject(t, [{ path: 'rules/briefs.md', text: '---\ndescription: "d"\n---\n' }]);
}

function makeInput(change: Partial<Input> & { readonly projectRoot: string }): Input {
  return {
    stdinText: makeStart('startup'),
    isOff: false,
    dataDir: DATA_DIR,
    configDirectory: CONFIG_DIRECTORY,
    recordDirectory: RECORD_DIRECTORY,
    ...change,
  };
}

function makeStart(source: string): string {
  return JSON.stringify({ session_id: SESSION_ID, source });
}

function makeOutput(projectRoot: string, rules: string): Context {
  const command = `\`bash ${ RUN_SH } claude/delegator/decisions/record ${ RECORD_DIRECTORY } ${
    DATA_DIR } ${ SESSION_ID } ${ projectRoot }\``;
  const additionalContext = [
    TEXT_HEAD,
    `Record the rest at once: ${ command } plus one of these, each value quoted, each quote`
    + ' copied from a line the person typed in this session:',
    ...TEXT_TAIL,
    `After a typed decision or a correction, propose a rule in one line, ${ rules }. ${
      RULE_FORM }`,
  ].join('\n');

  return {
    kind: 'output',
    json: JSON.stringify({
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext },
    }),
  };
}

function getAdditionalContext(context: Context): string {
  assert.equal(context.kind, 'output');

  const output: unknown = JSON.parse(context.json);

  assert.ok(isRecord(output) && isRecord(output.hookSpecificOutput));

  return String(output.hookSpecificOutput.additionalContext);
}

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
