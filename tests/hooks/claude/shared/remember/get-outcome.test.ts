import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { getOutcome } from '../../../../../hooks/claude/shared/remember/get-outcome.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../helpers/run-git.ts';

const NO_STATE = 'no state directory: CLAUDE_PLUGIN_DATA is not set, or neither '
  + 'CLAUDE_CONFIG_DIR nor HOME is';
const FIX = 'set CLAUDE_CONFIG_DIR or HOME, or reinstall the plugin';

const TIME = '2026-11-15T10:00:00.000Z';
const LOG_NAME = '15T10-00-00Z_s1.jsonl';
const PROMPT = makePrompt('go');

test('appends the typed prompt as one line with its time, newlines kept', (t) => {
  const { projectRoot, dataDir } = makeDirs(t);

  getOutcome({ stdinText: makePrompt('one'), dataDir, projectRoot, time: TIME });

  const stdinText = makePrompt('two\nlines');

  assert.deepEqual(getOutcome({ stdinText, dataDir, projectRoot, time: TIME }), {
    kind: 'written',
  });
  assert.equal(
    readFileSync(join(projectRoot, '.yapus', 'sessions', 'claude', '2026-11', LOG_NAME), 'utf8'),
    '{"time":"2026-11-15T10:00:00.000Z","prompt":"one"}\n'
      + '{"time":"2026-11-15T10:00:00.000Z","prompt":"two\\nlines"}\n',
  );
});

test('keeps a later prompt in another month in the file of the first prompt', (t) => {
  const { projectRoot, dataDir } = makeDirs(t);
  const sessionsDirectory = join(projectRoot, '.yapus', 'sessions');
  const later = '2026-12-01T09:30:00.000Z';

  getOutcome({ stdinText: makePrompt('one'), dataDir, projectRoot, time: TIME });
  getOutcome({ stdinText: makePrompt('two'), dataDir, projectRoot, time: later });

  assert.deepEqual(
    [
      readFileSync(getLogPath(projectRoot), 'utf8'),
      readdirSync(sessionsDirectory).sort(),
      readdirSync(join(sessionsDirectory, 'claude')),
      readdirSync(join(sessionsDirectory, 'claude', '2026-11')),
    ],
    [
      '{"time":"2026-11-15T10:00:00.000Z","prompt":"one"}\n'
        + '{"time":"2026-12-01T09:30:00.000Z","prompt":"two"}\n',
      ['.gitignore', 'claude'],
      ['2026-11'],
      [LOG_NAME],
    ],
  );
});

test('skips a prompt that opens with a task notification', (t) => {
  const { projectRoot, dataDir } = makeDirs(t);
  const stdinText = makePrompt('<task-notification>done</task-notification>');

  assert.deepEqual(getOutcome({ stdinText, dataDir, projectRoot, time: TIME }), {
    kind: 'silence',
  });
  assert.equal(existsSync(join(projectRoot, '.yapus')), false);
});

test('writes nothing and says nothing when the session is switched off', (t) => {
  const { projectRoot, dataDir } = makeDirs(t);

  mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'mode'), 'off');

  assert.deepEqual(getOutcome({ stdinText: PROMPT, dataDir, projectRoot, time: TIME }), {
    kind: 'silence',
  });
  assert.equal(existsSync(join(projectRoot, '.yapus')), false);
});

test('fails without writing when no project root is set', (t) => {
  const { dataDir } = makeDirs(t);
  const failure = {
    kind: 'failure',
    detail: 'CLAUDE_PROJECT_DIR is not an absolute directory; the prompt is not remembered',
  };

  assert.deepEqual(
    [
      getOutcome({ stdinText: PROMPT, dataDir, projectRoot: undefined, time: TIME }),
      getOutcome({ stdinText: PROMPT, dataDir, projectRoot: '', time: TIME }),
    ],
    [failure, failure],
  );
});

test('fails without creating a root that is relative or missing', (t) => {
  const { projectRoot, dataDir } = makeDirs(t);
  const missingRoot = join(projectRoot, 'gone');
  const outcomes = [
    getOutcome({ stdinText: PROMPT, dataDir, projectRoot: 'app', time: TIME }).kind,
    getOutcome({ stdinText: PROMPT, dataDir, projectRoot: missingRoot, time: TIME }).kind,
  ];

  assert.deepEqual([outcomes, existsSync(missingRoot)], [['failure', 'failure'], false]);
});

test('fails when the plugin data directory is unset or empty', (t) => {
  const { projectRoot } = makeDirs(t);
  const failure = {
    kind: 'failure',
    detail: `${ NO_STATE }; the prompt is not remembered; ${ FIX }`,
  };

  assert.deepEqual(
    [
      getOutcome({ stdinText: PROMPT, dataDir: undefined, projectRoot, time: TIME }),
      getOutcome({ stdinText: PROMPT, dataDir: '', projectRoot, time: TIME }),
    ],
    [failure, failure],
  );
  assert.equal(existsSync(join(projectRoot, '.yapus')), false);
});

test('fails with the path when the prompt log cannot be written', (t) => {
  const { projectRoot, dataDir } = makeDirs(t);

  writeFileSync(join(projectRoot, '.yapus'), 'a file where the directory goes');

  const outcome = getOutcome({ stdinText: PROMPT, dataDir, projectRoot, time: TIME });

  assert.match(
    JSON.stringify(outcome),
    /^\{"kind":"failure","detail":"cannot write .*\/sessions\/claude\/2026-11\/15T10-00-00Z_s1\.jsonl: .*; the prompt is not remembered"\}$/u,
  );
});

test('fails with the path when the harness directory cannot be read', (t) => {
  const { projectRoot, dataDir } = makeDirs(t);

  mkdirSync(join(projectRoot, '.yapus', 'sessions'), { recursive: true });
  writeFileSync(join(projectRoot, '.yapus', 'sessions', 'claude'), 'a file where it goes');

  const outcome = getOutcome({ stdinText: PROMPT, dataDir, projectRoot, time: TIME });

  assert.match(
    JSON.stringify(outcome),
    /^\{"kind":"failure","detail":"cannot read .*\/\.yapus\/sessions\/claude: ENOTDIR.*; the prompt is not remembered"\}$/u,
  );
});

test('leaves the prompt log out of git status in a repository', (t) => {
  const projectRoot = makeTempRepo(t);

  getOutcome({ stdinText: PROMPT, dataDir: makeTempDir(t), projectRoot, time: TIME });

  assert.deepEqual(
    [existsSync(getLogPath(projectRoot)), runGit(['status', '--porcelain'], projectRoot)],
    [true, ''],
  );
});

test('creates the session directories and the log private, .yapus with the default mode', (t) => {
  const { projectRoot, dataDir } = makeDirs(t);
  const defaultDirectory = join(projectRoot, 'default');

  mkdirSync(defaultDirectory);
  getOutcome({ stdinText: PROMPT, dataDir, projectRoot, time: TIME });

  assert.deepEqual(
    [
      getMode(join(projectRoot, '.yapus')),
      getMode(join(projectRoot, '.yapus', 'sessions')),
      getMode(join(projectRoot, '.yapus', 'sessions', 'claude')),
      getMode(join(projectRoot, '.yapus', 'sessions', 'claude', '2026-11')),
      getMode(getLogPath(projectRoot)),
    ],
    [getMode(defaultDirectory), 0o700, 0o700, 0o700, 0o600],
  );
});

test('leaves the existing session directories and log as they are', (t) => {
  const { projectRoot, dataDir } = makeDirs(t);
  const sessionsDirectory = join(projectRoot, '.yapus', 'sessions');
  const monthDirectory = dirname(getLogPath(projectRoot));

  mkdirSync(monthDirectory, { recursive: true });
  writeFileSync(getLogPath(projectRoot), '');
  chmodSync(sessionsDirectory, 0o755);
  chmodSync(monthDirectory, 0o755);
  chmodSync(getLogPath(projectRoot), 0o644);
  getOutcome({ stdinText: PROMPT, dataDir, projectRoot, time: TIME });

  assert.deepEqual(
    [getMode(sessionsDirectory), getMode(monthDirectory), getMode(getLogPath(projectRoot))],
    [0o755, 0o755, 0o644],
  );
});

test('writes the ignore file into an existing sessions directory that has none', (t) => {
  const projectRoot = makeTempRepo(t);

  mkdirSync(join(projectRoot, '.yapus', 'sessions'), { recursive: true });
  getOutcome({ stdinText: PROMPT, dataDir: makeTempDir(t), projectRoot, time: TIME });

  assert.deepEqual(
    [existsSync(getLogPath(projectRoot)), runGit(['status', '--porcelain'], projectRoot)],
    [true, ''],
  );
});

test('leaves an existing ignore file byte for byte', (t) => {
  const { projectRoot, dataDir } = makeDirs(t);
  const ignorePath = join(projectRoot, '.yapus', 'sessions', '.gitignore');

  mkdirSync(dirname(ignorePath), { recursive: true });
  writeFileSync(ignorePath, '!*.jsonl');
  getOutcome({ stdinText: PROMPT, dataDir, projectRoot, time: TIME });

  assert.deepEqual(
    [readFileSync(ignorePath, 'utf8'), existsSync(getLogPath(projectRoot))],
    ['!*.jsonl', true],
  );
});

test('writes a deleted ignore file again', (t) => {
  const { projectRoot, dataDir } = makeDirs(t);
  const ignorePath = join(projectRoot, '.yapus', 'sessions', '.gitignore');

  getOutcome({ stdinText: PROMPT, dataDir, projectRoot, time: TIME });
  rmSync(ignorePath);
  getOutcome({ stdinText: PROMPT, dataDir, projectRoot, time: TIME });

  assert.equal(readFileSync(ignorePath, 'utf8'), '*\n');
});

function getLogPath(projectRoot: string): string {
  return join(projectRoot, '.yapus', 'sessions', 'claude', '2026-11', LOG_NAME);
}

function getMode(path: string): number {
  return statSync(path).mode & 0o777;
}

function makePrompt(prompt: string): string {
  return JSON.stringify({ session_id: 's1', prompt, hook_event_name: 'UserPromptSubmit' });
}

function makeDirs(t: TestContext): { readonly projectRoot: string; readonly dataDir: string } {
  return { projectRoot: makeTempDir(t), dataDir: makeTempDir(t) };
}
