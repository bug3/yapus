import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type {
  BoxRow,
} from '../../../../../../hooks/shared/decisions/decision-row-kinds.ts';
import {
  readDecisionRows,
} from '../../../../../../hooks/shared/decisions/read-decision-rows.ts';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import {
  COLOR,
  makeBoxInput,
  MULTI_SELECT,
  OTHER,
  RECOMMENDED,
  SESSION_ID,
  SIZES,
} from './make-box-input.ts';
import { machinePaths } from '../../../../../helpers/store/machine-paths.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const PROGRAM = 'claude/memento/decisions/capture';
const MAIN = join(HOOKS, PROGRAM, 'main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const NO_RECORD_DIRECTORY = 'yapus memento decisions capture: the configuration directory, '
  + 'CLAUDE_CONFIG_DIR or else .claude under HOME, is not set or not an absolute path; the box '
  + 'answer is not written to the decision record';

interface HookEnv {
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
  readonly projectRoot: string;
}

test('exits 0 with no output and writes a row per question in the machine store', (t) => {
  const hookEnv = makeHookEnv(t);
  const hookRun = runHook(hookEnv.env, makeBoxInput(MULTI_SELECT));
  const recordDirectory = join(hookEnv.home, '.yapus', 'user-data', 'decisions');

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.deepEqual(readForms(recordDirectory, hookEnv.projectRoot), [
    ['Red (Recommended)', 'took-recommended'],
    [['Small', 'Large'], 'no-recommendation'],
  ]);
});

test('writes to the machine store under HOME with CLAUDE_CONFIG_DIR set', (t) => {
  const hookEnv = makeHookEnv(t);
  const configDirectory = makeTempDir(t);
  const hookRun = runHook(
    { ...hookEnv.env, CLAUDE_CONFIG_DIR: configDirectory },
    makeBoxInput(RECOMMENDED),
  );

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  const recordDirectory = join(hookEnv.home, '.yapus', 'user-data', 'decisions');

  assert.deepEqual(readForms(recordDirectory, hookEnv.projectRoot), [
    ['Red (Recommended)', 'took-recommended'],
    [['Small'], 'no-recommendation'],
  ]);
  assert.equal(existsSync(join(hookEnv.home, '.claude')), false);
});

test('exits 0 with the lesson ask naming the record command as PostToolUse context after '
  + 'another option', (t) => {
  const hookEnv = makeHookEnv(t);
  const configDirectory = join(hookEnv.home, '.claude');
  const pluginDataDir = join(configDirectory, 'plugins', 'data', 'memento-inline');
  const hookRun = runHook(
    { ...hookEnv.env, CLAUDE_PLUGIN_DATA: pluginDataDir },
    makeBoxInput(OTHER),
  );
  const output: unknown = JSON.parse(hookRun.stdout);

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.ok(isRecord(output) && isRecord(output.hookSpecificOutput));
  assert.equal(output.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.ok(String(output.hookSpecificOutput.additionalContext).includes(
    '\nFind the lesson of each such row by the steps below, put it in its one place, and record '
      + `where with \`bash ${ RUN_SH } claude/memento/decisions/record ${
        join(hookEnv.home, '.yapus', 'user-data', 'decisions') } ${
        getStateDirectory(hookEnv.env, configDirectory) } ${ SESSION_ID } ${
        hookEnv.projectRoot }\` \`lesson <id> --home `,
  ));
});

test('exits 0 with no output after another option without a plugin data directory', (t) => {
  const hookEnv = makeHookEnv(t);
  const hookRun = runHook(hookEnv.env, makeBoxInput(OTHER));
  const recordDirectory = join(hookEnv.home, '.yapus', 'user-data', 'decisions');

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
  assert.deepEqual(readForms(recordDirectory, hookEnv.projectRoot), [
    ['Blue', 'other-option'],
    [['Small'], 'no-recommendation'],
  ]);
});

test('exits 0 with the cause as a systemMessage and writes nothing for stdin it cannot '
  + 'read', (t) => {
  const hookEnv = makeHookEnv(t);
  const hookRun = runHook(hookEnv.env, '{');

  assert.deepEqual([hookRun.status, JSON.parse(hookRun.stdout), hookRun.stderr], [
    0,
    {
      systemMessage: 'yapus memento decisions capture: stdin is not JSON; the box answer is not '
        + 'written to the decision record',
    },
    '',
  ]);
  assert.equal(existsSync(join(hookEnv.home, '.claude')), false);
});

test('exits 0 with the cause as a systemMessage and writes nothing without a project '
  + 'root', (t) => {
  const hookEnv = makeHookEnv(t);
  const env = { ...hookEnv.env };

  delete env.CLAUDE_PROJECT_DIR;

  const hookRun = runHook(env, makeBoxInput(RECOMMENDED));

  assert.deepEqual([hookRun.status, getLineCount(hookRun.stdout), hookRun.stderr], [0, 1, '']);
  assert.match(String(readSystemMessage(hookRun.stdout)), /CLAUDE_PROJECT_DIR is not an absolute/u);
  assert.equal(existsSync(join(hookEnv.home, '.claude')), false);
});

test('exits 0 with the cause as a systemMessage without HOME or CLAUDE_CONFIG_DIR', (t) => {
  const hookEnv = makeHookEnv(t);
  const env = { ...hookEnv.env };

  delete env.HOME;

  const hookRun = runHook(env, makeBoxInput(RECOMMENDED));

  assert.deepEqual([hookRun.status, JSON.parse(hookRun.stdout), hookRun.stderr], [
    0,
    { systemMessage: NO_RECORD_DIRECTORY },
    '',
  ]);
});

test('exits 0 with the cause as a systemMessage and writes nothing for a relative '
  + 'CLAUDE_CONFIG_DIR', (t) => {
  const hookEnv = makeHookEnv(t);
  const env = { ...hookEnv.env, CLAUDE_CONFIG_DIR: '.claude' };
  const hookRun = runHook(env, makeBoxInput(RECOMMENDED));

  assert.deepEqual([hookRun.status, JSON.parse(hookRun.stdout), hookRun.stderr], [
    0,
    { systemMessage: NO_RECORD_DIRECTORY },
    '',
  ]);
  assert.deepEqual(readdirSync(hookEnv.home), []);
});

test('exits 0 with the cause as a systemMessage and asks for no rule when the record cannot be '
  + 'written', (t) => {
  const hookEnv = makeHookEnv(t);
  const recordDirectory = join(hookEnv.home, '.yapus', 'user-data', 'decisions');

  mkdirSync(dirname(recordDirectory), { recursive: true });
  writeFileSync(recordDirectory, 'a file');

  const hookRun = runHook(hookEnv.env, makeBoxInput(OTHER));

  assert.deepEqual([hookRun.status, getLineCount(hookRun.stdout), hookRun.stderr], [0, 1, '']);
  assert.match(
    String(readSystemMessage(hookRun.stdout)),
    /^yapus memento decisions capture: cannot write the decision record: .+; the box answer is not written to the decision record$/u,
  );
});

test('exits 0 through the bash entry point and writes the rows', (t) => {
  const hookEnv = makeHookEnv(t);
  const entryRun = spawnSync('bash', [RUN_SH, PROGRAM], {
    encoding: 'utf8',
    env: hookEnv.env,
    input: makeBoxInput(RECOMMENDED),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
  const recordDirectory = join(hookEnv.home, '.yapus', 'user-data', 'decisions');

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, '', '']);
  assert.deepEqual(readForms(recordDirectory, hookEnv.projectRoot), [
    ['Red (Recommended)', 'took-recommended'],
    [['Small'], 'no-recommendation'],
  ]);
});

function runHook(env: NodeJS.ProcessEnv, stdinText: string) {
  return spawnSync(process.execPath, [MAIN], {
    cwd: env.TMPDIR,
    encoding: 'utf8',
    env,
    input: stdinText,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// Each box row's answer and form, in row order, after checking that every
// row names the project and the two rows ask the questions of the recorded
// box.
function readForms(recordDirectory: string, projectRoot: string): readonly (readonly unknown[])[] {
  const { rows, unreadable } = readDecisionRows(recordDirectory);
  const boxRows = rows.filter((row): row is BoxRow => row.kind === 'box');

  assert.deepEqual([unreadable, boxRows.length], [0, rows.length]);
  assert.ok(boxRows.every((row) => row.project === projectRoot));
  assert.deepEqual(boxRows.map(({ question }) => question), [COLOR, SIZES]);

  return boxRows.map((row) => [row.answer, row.form]);
}

// The systemMessage of the hook's JSON output, which holds no other field.
function readSystemMessage(stdout: string): unknown {
  const output: unknown = JSON.parse(stdout);

  assert.ok(isRecord(output));
  assert.deepEqual(Object.keys(output), ['systemMessage']);

  return output.systemMessage;
}

// The lines of text that ends in a newline.
function getLineCount(text: string): number {
  return text.split('\n').length - 1;
}

// The caller's environment with HOME, TMPDIR and the project root in the
// test's own directories, and CLAUDE_CONFIG_DIR and CLAUDE_PLUGIN_DATA
// empty, which read as not set, so no test writes the person's own record.
function makeHookEnv(t: TestContext): HookEnv {
  const home = makeTempDir(t);
  const projectRoot = makeTempDir(t);

  return {
    env: {
      ...process.env,
      CLAUDE_CONFIG_DIR: '',
      CLAUDE_PLUGIN_DATA: '',
      HOME: home,
      TMPDIR: home,
      CLAUDE_PROJECT_DIR: projectRoot,
    },
    home,
    projectRoot,
  };
}

// The state directory of the inline origin under the configuration given.
function getStateDirectory(env: NodeJS.ProcessEnv, configDirectory: string): string {
  return machinePaths({ home: String(env.HOME), configDirectory, origin: 'inline' }).claudeState;
}
