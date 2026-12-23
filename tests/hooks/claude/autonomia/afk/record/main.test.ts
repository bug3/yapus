import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import {
  getRunStatePath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { type AfkRun, makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude/autonomia/afk/record/main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const EXECUTABLE = 0o755;
const DECIDE = [
  'decide',
  '--subject', 'the config format',
  '--choice', 'JSON',
  '--reason', 'it\'s what "the project" reads; $HOME `x`',
  '--way-back', 'revert the commit',
];

test('appends a decision row through the bash entry point and names it', (t) => {
  const run = makeAfkRun(t);
  const recordRun = spawnSync(
    'bash',
    [RUN_SH, 'claude/autonomia/afk/record', run.dataDir, run.sessionId, ...DECIDE],
    { cwd: run.projectRoot, encoding: 'utf8', timeout: SUBPROCESS_TIMEOUT_MS },
  );
  const [row] = readRows(run);

  assert.deepEqual(
    [recordRun.status, recordRun.stdout, recordRun.stderr],
    [
      0,
      `recorded decision row 1 and row ${ String(getTime(row)).slice(0, 7) }:1 of the person's `
        + 'decision record\n',
      '',
    ],
  );
  assert.deepEqual(row, {
    n: 1,
    time: getTime(row),
    kind: 'decision',
    source: 'recommendation',
    subject: 'the config format',
    choice: 'JSON',
    reason: 'it\'s what "the project" reads; $HOME `x`',
    wayBack: 'revert the commit',
    publicInterface: false,
  });
});

test('exits 2 naming the decision row kept when the run names no record directory', (t) => {
  const run = makeAfkRun(t, { state: { recordDirectory: undefined } });
  const recordRun = runRecord([run.dataDir, run.sessionId, ...DECIDE]);

  assert.equal(recordRun.status, 2);
  assert.match(
    recordRun.stderr,
    /^yapus autonomia afk record: recorded decision row 1 in the run's record alone, not in /u,
  );
  assert.equal(readRows(run).length, 1);
});

test('prints a search through the bash entry point', (t) => {
  const run = makeAfkRun(t);
  const recordRun = runRecord([run.dataDir, run.sessionId, 'search', 'config format', 'biçim']);

  assert.deepEqual(
    [recordRun.status, recordRun.stdout, recordRun.stderr],
    [0, 'no decision of the record matches\n', ''],
  );
});

test('exits 2 with the usage for the propose word and writes no row', (t) => {
  const run = makeAfkRun(t);
  const recordRun = runRecord([
    run.dataDir, run.sessionId,
    'propose', '--rule', 'Write configuration as JSON.', '--scope', 'all', '--reason', 'why',
  ]);

  assert.equal(recordRun.status, 2);
  assert.match(recordRun.stderr, /^yapus autonomia afk record: usage: /u);
  assert.doesNotMatch(recordRun.stderr, /propose/u);
  assert.equal(existsSync(join(run.state.runDirectory, 'record.jsonl')), false);
});

test('exits 2 naming the cause for a hold on no guard row', (t) => {
  const run = makeAfkRun(t);

  writeFileSync(join(run.state.runDirectory, 'finish.json'), JSON.stringify({
    items: [{ id: 'F1', text: 'x', check: { kind: 'command', command: 'true' } }],
    fences: [],
  }));
  const recordRun = runRecord([run.dataDir, run.sessionId, 'hold', 'F1', '1']);

  assert.deepEqual([recordRun.status, recordRun.stdout], [2, '']);
  assert.equal(
    recordRun.stderr,
    'yapus autonomia afk record: row 1 does not exist; hold an item only on a guard\'s skip '
      + 'or refuse row\n',
  );
  assert.equal(existsSync(join(run.state.runDirectory, 'record.jsonl')), false);
});

test('appends an ask row through the bash entry point and names it', (t) => {
  const run = makeAfkRun(t);

  writeAskableRun(run);
  const recordRun = spawnSync(
    'bash',
    [
      RUN_SH, 'claude/autonomia/afk/record', run.dataDir, run.sessionId,
      'ask', 'F1', '--question', 'Is it ok?', '--reason', 'plan.md:9', '--source', 'plan',
    ],
    { cwd: run.projectRoot, encoding: 'utf8', timeout: SUBPROCESS_TIMEOUT_MS },
  );
  const [row] = readRows(run);

  assert.deepEqual(
    [recordRun.status, recordRun.stdout, recordRun.stderr],
    [
      0,
      'recorded ask row 1 on F1; while every item that does not pass is asked or held, your '
        + 'stop passes and the run waits: end your turn with a message that names each '
        + 'question\n',
      '',
    ],
  );
  assert.deepEqual(row, {
    n: 1,
    time: getTime(row),
    kind: 'ask',
    items: ['F1'],
    question: 'Is it ok?',
    reason: 'plan.md:9',
    source: 'plan',
  });
});

test('exits 2 and writes no ask row when the run has ended', (t) => {
  const run = makeAfkRun(t);

  writeAskableRun(run);
  writeRunState(run.dataDir, run.sessionId, {
    ...run.state,
    endedAt: new Date().toISOString(),
    endReason: 'off',
  });
  const recordRun = runRecord([
    run.dataDir, run.sessionId, 'ask', 'F1', '--question', 'Is it ok?', '--reason', 'r',
  ]);

  assert.deepEqual(
    [recordRun.status, recordRun.stderr],
    [2, 'yapus autonomia afk record: the afk run of this session has ended\n'],
  );
  assert.equal(existsSync(join(run.state.runDirectory, 'record.jsonl')), false);
});

test('names the ask word in the usage', (t) => {
  const run = makeAfkRun(t);
  const recordRun = runRecord([run.dataDir, run.sessionId, 'ask', 'F1']);

  assert.equal(recordRun.status, 2);
  assert.ok(recordRun.stderr.includes(
    'ask F<n> [F<n> ...] --question <text> --reason <text> [--source agreement|plan]',
  ));
});

test('names both judge ids in the usage', (t) => {
  const run = makeAfkRun(t);
  const recordRun = runRecord([run.dataDir, run.sessionId, 'judge', 'R01']);

  assert.equal(recordRun.status, 2);
  assert.ok(recordRun.stderr.includes('; judge F<n>|R<n>; '));
});

test('exits 2 with the usage for arguments that are not a request', (t) => {
  const run = makeAfkRun(t);
  const recordRun = runRecord([run.dataDir, run.sessionId, 'decide', '--subject', 'x']);

  assert.equal(recordRun.status, 2);
  assert.match(recordRun.stderr, /^yapus autonomia afk record: usage: /u);
});

test('names every decision source in the usage', (t) => {
  const run = makeAfkRun(t);
  const recordRun = runRecord([run.dataDir, run.sessionId, 'decide', '--subject', 'x']);

  assert.ok(recordRun.stderr.includes(
    '[--source recommendation|agreement|plan|project | --source precedent --precedents <id>,<id>]',
  ));
});

test('exits 2 with the usage for an unsafe session id', (t) => {
  const recordRun = runRecord([makeTempDir(t), '../s1', 'judge', 'F1']);

  assert.equal(recordRun.status, 2);
  assert.match(recordRun.stderr, /usage: /u);
});

test('exits 2 when the session has no run', (t) => {
  const recordRun = runRecord([makeTempDir(t), 's1', 'judge', 'F1']);

  assert.deepEqual(
    [recordRun.status, recordRun.stderr],
    [2, 'yapus autonomia afk record: this session has no afk run\n'],
  );
});

test('exits 2 naming a run state that is not valid', (t) => {
  const run = makeAfkRun(t);
  const path = getRunStatePath(run.dataDir, run.sessionId);

  writeFileSync(path, '{}');
  const recordRun = runRecord([run.dataDir, run.sessionId, ...DECIDE]);

  assert.deepEqual(
    [recordRun.status, recordRun.stderr],
    [2, `yapus autonomia afk record: ${ path } is not an afk run state\n`],
  );
});

test('exits 2 and prints no search when the run has ended', (t) => {
  const run = makeAfkRun(t);

  writeRunState(run.dataDir, run.sessionId, {
    ...run.state,
    endedAt: new Date().toISOString(),
    endReason: 'off',
  });
  const recordRun = runRecord([run.dataDir, run.sessionId, 'search', 'config']);

  assert.deepEqual(
    [recordRun.status, recordRun.stdout, recordRun.stderr],
    [2, '', 'yapus autonomia afk record: the afk run of this session has ended\n'],
  );
});

test('exits 2 and writes no row when the run has ended', (t) => {
  const run = makeAfkRun(t);

  writeRunState(run.dataDir, run.sessionId, {
    ...run.state,
    endedAt: new Date().toISOString(),
    endReason: 'off',
  });
  const recordRun = runRecord([run.dataDir, run.sessionId, ...DECIDE]);

  assert.deepEqual(
    [recordRun.status, recordRun.stderr],
    [2, 'yapus autonomia afk record: the afk run of this session has ended\n'],
  );
  assert.equal(existsSync(join(run.state.runDirectory, 'record.jsonl')), false);
});

test('writes a start limit row from the first claude on PATH', (t) => {
  const run = makeAfkRun(t);
  const bin = makeTempDir(t);
  const claude = join(bin, 'claude');

  writeFileSync(claude, '#!/bin/sh\nprintf \'  Current week (all models): 31%% used\\n\'\n');
  chmodSync(claude, EXECUTABLE);
  const recordRun = spawnSync(process.execPath, [MAIN, run.dataDir, run.sessionId, 'limit'], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${ bin }:${ process.env.PATH ?? '' }` },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
  const [row] = readRows(run);

  assert.deepEqual(
    [recordRun.status, recordRun.stdout, recordRun.stderr],
    [0, 'recorded limit row 1: Current week (all models): 31% used\n', ''],
  );
  assert.deepEqual(row, {
    n: 1,
    time: getTime(row),
    kind: 'limit',
    phase: 'start',
    lines: ['Current week (all models): 31% used'],
  });
});

test('writes a start limit row with its cause on a billed login', (t) => {
  const run = makeAfkRun(t, {
    state: { billing: { authMethod: 'api-key', apiProvider: 'firstParty' } },
  });
  const recordRun = runRecord([run.dataDir, run.sessionId, 'limit']);

  assert.deepEqual(
    [recordRun.status, recordRun.stdout, recordRun.stderr],
    [
      0,
      'recorded limit row 1: not read, the run\'s login is not a claude.ai subscription\n',
      '',
    ],
  );
});

test('appends a direction row through the bash entry point and names it', (t) => {
  const run = makeAfkRun(t);
  const recordRun = spawnSync(
    'bash',
    [
      RUN_SH, 'claude/autonomia/afk/record', run.dataDir, run.sessionId,
      'direction', '--stand', 'G1 is half built', '--spent', 'G1: 30', '--drift', 'none',
      '--next', 'start S3',
    ],
    { cwd: run.projectRoot, encoding: 'utf8', timeout: SUBPROCESS_TIMEOUT_MS },
  );
  const [row] = readRows(run);

  assert.deepEqual(
    [recordRun.status, recordRun.stdout, recordRun.stderr],
    [0, 'recorded direction row 1\n', ''],
  );
  assert.deepEqual(row, {
    n: 1,
    time: getTime(row),
    kind: 'direction',
    stand: 'G1 is half built',
    spent: 'G1: 30',
    drift: 'none',
    next: 'start S3',
  });
});

test('names the limit and direction words in the usage', (t) => {
  const run = makeAfkRun(t);
  const recordRun = runRecord([run.dataDir, run.sessionId, 'direction', '--stand', 'x']);

  assert.equal(recordRun.status, 2);
  assert.ok(recordRun.stderr.includes(
    '; limit; direction --stand <text> --spent <text> --drift <text> --next <text> '
      + '[--previous <text>]',
  ));
});

function runRecord(args: readonly string[]) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// A finish.json of one command item, F1, whose last finish check failed.
function writeAskableRun(run: AfkRun): void {
  const { runDirectory } = run.state;

  writeFileSync(join(runDirectory, 'finish.json'), JSON.stringify({
    items: [{ id: 'F1', text: 'x', check: { kind: 'command', command: 'false' } }],
    fences: [],
  }));
  writeFileSync(join(runDirectory, 'finish-results.json'), JSON.stringify({
    checkedAt: new Date().toISOString(),
    stamp: 'abc',
    items: [{ id: 'F1', outcome: 'fail', exitCode: 1 }],
  }));
}

function readRows(run: AfkRun): readonly unknown[] {
  return readFileSync(join(run.state.runDirectory, 'record.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line): unknown => JSON.parse(line));
}

// The row's time, when it is what toISOString writes.
function getTime(row: unknown): string | undefined {
  const time = isRecord(row) ? row.time : undefined;
  const parsed = typeof time === 'string' ? Date.parse(time) : Number.NaN;

  return !Number.isNaN(parsed) && new Date(parsed).toISOString() === time ? time : undefined;
}
