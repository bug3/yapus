import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import {
  RETURN_WORDS_PATH,
} from '../../../../../hooks/claude/orchestra/contract/read-return-words.ts';
import { OLD_AGENTS } from '../../../../../hooks/claude/orchestra/record-agent-row.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../helpers/state/make-state-dirs.ts';

const NO_STATE = 'no state directory: CLAUDE_PLUGIN_DATA is not set, or neither '
  + 'CLAUDE_CONFIG_DIR nor HOME is';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude/orchestra/report/main.ts');
const SUBPROCESS_TIMEOUT_MS = 10000;
const ROW = '{"time":"t","hook":"launch","sessionId":"s","subject":"orchestra:reader",'
  + '"allowed":true,"reason":"","description":"[deep] x"}\n';
const BUG_HUNTER_ROW = '\n| unused agent type | orchestra:bug-hunter | ';

test('exits 0 and prints the report of the record in the directory argument', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), ROW);

  const run = runReport([dataDir], {});

  assert.equal(run.status, 0);
  assert.match(run.stdout, /^# orchestra record report\n/u);
  assert.match(run.stdout, /\n\| orchestra:reader \| 1 \|/u);
});

test('reads the record in the state directory of CLAUDE_PLUGIN_DATA with no argument', (t) => {
  const { stateDirectory, env } = makeStateDirs(t, { plugin: 'orchestra', origin: 'inline' });

  mkdirSync(stateDirectory, { recursive: true });
  mkdirSync(join(stateDirectory, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(stateDirectory, 'global', 'orchestra', 'agents.jsonl'), ROW);

  const run = runReport([], env);

  assert.deepEqual([run.status, run.stderr], [0, '']);
  assert.match(run.stdout, /\n\| orchestra:reader \| 1 \|/u);
});

test('exits 2 naming a CLAUDE_PLUGIN_DATA that names no plugin without an argument', (t) => {
  const { env } = makeStateDirs(t, { plugin: 'orchestra', origin: 'inline' });
  const run = runReport([], { ...env, CLAUDE_PLUGIN_DATA: makeTempDir(t) });

  assert.deepEqual([run.status, run.stdout], [2, '']);
  assert.match(
    run.stderr,
    /^yapus orchestra report: the plugin data directory [^\n]* is not named /u,
  );
});

test('exits 2 saying there is no state directory for an empty CLAUDE_PLUGIN_DATA', () => {
  const run = runReport([], {});

  assert.deepEqual([run.status, run.stdout, run.stderr], [
    2,
    '',
    `yapus orchestra report: ${ NO_STATE }; give the state directory as the argument\n`,
  ]);
});

test('renames a record under its old name and reports its rows', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(dirname(join(dataDir, 'global', 'orchestra', OLD_AGENTS.name)), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', OLD_AGENTS.name), ROW);

  const run = runReport([dataDir], {});

  assert.match(run.stdout, /\n\| orchestra:reader \| 1 \|/u);
  assert.deepEqual(
    [
      readFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), 'utf8'),
      existsSync(join(dataDir, 'global', 'orchestra', OLD_AGENTS.name)),
    ],
    [ROW, false],
  );
});

test('names no unused bug-hunter without a global bug hunt file', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), ROW);

  const run = runReport([dataDir], {});

  assert.deepEqual([run.status, run.stdout.includes(BUG_HUNTER_ROW)], [0, false]);
});

test('names no unused bug-hunter while the global bug hunt file holds off', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), ROW);
  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'bug-hunt'), 'off\n');

  const run = runReport([dataDir], {});

  assert.deepEqual([run.status, run.stdout.includes(BUG_HUNTER_ROW)], [0, false]);
});

test('names the bug-hunter unused while the global bug hunt file holds on', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), ROW);
  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'bug-hunt'), 'on\n');

  const run = runReport([dataDir], {});

  assert.deepEqual([run.status, run.stdout.includes(BUG_HUNTER_ROW)], [0, true]);
});

test('names no unused bug-hunter while the global bug hunt file cannot be read', (t) => {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'agents.jsonl'), ROW);
  mkdirSync(join(dataDir, 'global', 'orchestra', 'bug-hunt'));

  const run = runReport([dataDir], {});

  assert.deepEqual([run.status, run.stdout.includes(BUG_HUNTER_ROW)], [0, false]);
});

test('exits 2 and names the file it cannot read', (t) => {
  const dataDir = makeTempDir(t);
  const run = runReport([dataDir], {});

  assert.equal(run.status, 2);
  assert.match(
    run.stderr,
    /^yapus orchestra report: cannot read .*agents\.jsonl: ENOENT/u,
  );
});

test('exits 2 and names the return words file it cannot read', (t) => {
  const hooks = join(realpathSync(makeTempDir(t)), 'hooks');
  const wordsPath = join(hooks, relative(HOOKS, RETURN_WORDS_PATH));

  cpSync(HOOKS, hooks, { recursive: true });
  writeFileSync(wordsPath, '{');

  const run = runReport([makeTempDir(t)], {}, join(hooks, relative(HOOKS, MAIN)));

  assert.equal(run.status, 2);
  assert.equal(run.stderr, `yapus orchestra report: ${ wordsPath } is not JSON; fix the file\n`);
});

function runReport(args: readonly string[], env: NodeJS.ProcessEnv, main = MAIN) {
  return spawnSync(process.execPath, [main, ...args], {
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PLUGIN_DATA: '', ...env },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
