import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  type Context,
  getContext,
  type Input,
} from '../../../../../../hooks/claude/orchestra/hunt/start/get-context.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const NO_STATE = 'no state directory: CLAUDE_PLUGIN_DATA is not set, or neither '
  + 'CLAUDE_CONFIG_DIR nor HOME is';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const TEMPLATE = readFileSync(join(HOOKS, 'claude/orchestra/hunt/hunt.md'), 'utf8');
const SESSION_ID = '0f3c2a9e-6b1d-4c7a-9e2f-5d8b1a7c3e40';
const PROJECT = '/home/person/work/app';
const NOT_GIVEN = 'the bug hunt\'s session text is not given; the person fixes that and runs '
  + '/orchestra:bug-hunt on';
const REPLACES = 'the person replaces it with a file that holds on or off';

test('gives the session text with this session\'s count command while its switch is on', (t) => {
  const dataDir = makeTempDir(t);

  writeSessionSwitch(dataDir, 'on');

  assert.deepEqual(getContext(makeInput(dataDir)), makeOutput(dataDir));
});

test('gives the session text while the global switch is on', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'bug-hunt'), 'on\n');

  assert.deepEqual(
    getContext(makeInput(dataDir, { stdinText: makeStart('compact') })),
    makeOutput(dataDir),
  );
});

test('is silent with no switch file', (t) => {
  assert.deepEqual(getContext(makeInput(makeTempDir(t))), { kind: 'silence' });
});

test('is silent while the session\'s switch is off and the global one on', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'bug-hunt'), 'on\n');
  writeSessionSwitch(dataDir, 'off');

  assert.deepEqual(getContext(makeInput(dataDir)), { kind: 'silence' });
});

test('is silent in a session switched off while the bug hunt is on', (t) => {
  const dataDir = makeTempDir(t);

  writeSessionSwitch(dataDir, 'on');

  assert.deepEqual(getContext(makeInput(dataDir, { isOff: true })), { kind: 'silence' });
});

test('is silent while the switch is off whatever the project root', (t) => {
  const dataDir = makeTempDir(t);

  writeSessionSwitch(dataDir, 'off');

  assert.deepEqual(
    getContext(makeInput(dataDir, { projectRoot: 'app' })),
    { kind: 'silence' },
  );
});

test('fails naming a switch file that holds neither on nor off', (t) => {
  const dataDir = makeTempDir(t);
  const path = writeSessionSwitch(dataDir, 'yes');

  assert.deepEqual(
    getContext(makeInput(dataDir)),
    { kind: 'failure', detail: `${ path } holds no bug hunt state; ${ NOT_GIVEN }` },
  );
});

test('fails when the switch file cannot be read', (t) => {
  const dataDir = makeTempDir(t);
  const path = join(dataDir, 'global', 'orchestra', 'bug-hunt');

  mkdirSync(path, { recursive: true });

  const context = getContext(makeInput(dataDir));

  assert.equal(context.kind, 'failure');
  assert.ok(context.detail.startsWith(`cannot read ${ path }: EISDIR`), context.detail);
  assert.ok(context.detail.endsWith(`; ${ REPLACES }`), context.detail);
});

test('fails for stdin that is not JSON', (t) => {
  assert.deepEqual(
    getContext(makeInput(makeTempDir(t), { stdinText: '{' })),
    { kind: 'failure', detail: `stdin is not JSON; ${ NOT_GIVEN }` },
  );
});

test('fails with no data directory', () => {
  assert.deepEqual(
    getContext(makeInput(undefined)),
    { kind: 'failure', detail: `${ NO_STATE }; ${ NOT_GIVEN }` },
  );
});

test('fails with a relative project root while the switch is on', (t) => {
  const dataDir = makeTempDir(t);

  writeSessionSwitch(dataDir, 'on');

  assert.deepEqual(
    getContext(makeInput(dataDir, { projectRoot: 'app' })),
    { kind: 'failure', detail: `CLAUDE_PROJECT_DIR is not an absolute path; ${ NOT_GIVEN }` },
  );
});

test('fails with a project root that holds a line break while the switch is on', (t) => {
  const dataDir = makeTempDir(t);

  writeSessionSwitch(dataDir, 'on');

  assert.deepEqual(
    getContext(makeInput(dataDir, { projectRoot: '/work\n/other' })),
    { kind: 'failure', detail: `the project directory holds a line break; ${ NOT_GIVEN }` },
  );
});

function writeSessionSwitch(dataDir: string, text: string): string {
  const path = join(dataDir, 'sessions', SESSION_ID, 'orchestra', 'bug-hunt');

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ text }\n`);

  return path;
}

function makeInput(dataDir: string | undefined, change: Partial<Input> = {}): Input {
  return {
    stdinText: makeStart('startup'),
    isOff: false,
    dataDir,
    projectRoot: PROJECT,
    ...change,
  };
}

function makeStart(source: string): string {
  return JSON.stringify({ session_id: SESSION_ID, source });
}

function makeOutput(dataDir: string): Context {
  const command = `\`bash ${ RUN_SH } claude/orchestra/hunt/count ${ dataDir } ${ SESSION_ID } ${
    PROJECT }\``;
  const additionalContext = TEMPLATE.replace('{command}', command).trimEnd();

  return {
    kind: 'output',
    json: JSON.stringify({
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext },
    }),
  };
}
