import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  endRun,
  type RunEnding,
} from '../../../../../../../hooks/claude/autonomia/afk/command/words/end-run.ts';
import {
  recordLaunchLimit,
} from '../../../../../../../hooks/claude/autonomia/afk/command/words/record-launch-limit.ts';
import {
  getRestorePointRef,
} from '../../../../../../../hooks/claude/autonomia/afk/restore-point/get-restore-point-ref.ts';
import {
  recordRestorePoint,
} from '../../../../../../../hooks/shared/afk/restore/record-restore-point.ts';
import {
  writeRestorePoint,
} from '../../../../../../../hooks/shared/afk/restore/write-restore-point.ts';
import {
  getActiveMarkerPath,
  getRunStatePath,
} from '../../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import {
  type EndReason,
  readRunState,
} from '../../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  writeRunState,
} from '../../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import {
  RUN_SESSION,
} from '../../../../../../../hooks/claude/shared/afk/state/read-run-link.ts';
import {
  getSettingPath,
} from '../../../../../../../hooks/shared/settings/resolve-setting.ts';
import { recordAgentRow } from '../../../../../../../hooks/claude/orchestra/record-agent-row.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../../helpers/run-git.ts';
import {
  type AfkRun,
  getRunState,
  makeAfkRun,
} from '../../../../shared/afk/helpers/make-afk-run.ts';
import { getRunName } from '../../../../../../../hooks/shared/afk/get-run-directory.ts';

const ENDED_AT = '2026-11-30T23:00:00.000Z';
const OTHER_START = '2026-11-30T11:23:04.539Z';
// A start whose 12-hour deadline is past at ENDED_AT, as a session that died
// in its run leaves it.
const DEAD_START = '2026-11-30T10:59:59.999Z';
// Moves its first argument to its second and removes its third, 300 ms on.
const HOLD_LOCK = 'const fs = require("node:fs"); const [from, to, lock] = process.argv.slice(1); '
  + 'setTimeout(() => { fs.renameSync(from, to); fs.rmSync(lock); }, 300);';

test('ends the run as off, writes the report and gives its head', (t) => {
  const run = makeRunWithPoint(t);
  const ended = endRun(run, getEnding(run, 'off'));
  const read = readRunState(run.dataDir, run.sessionId);
  const report = readFileSync(join(run.state.runDirectory, 'return.md'), 'utf8');

  assert.ok(ended.kind === 'ended');
  assert.deepEqual(
    [ended.runName, read],
    [
      getRunName(run.state.runDirectory),
      { kind: 'run', state: { ...run.state, endedAt: ENDED_AT, endReason: 'off' } },
    ],
  );
  assert.match(ended.head, new RegExp(`^afk run ${ run.state.runId }: off, `, 'u'));
  assert.ok(report.startsWith(`# ${ ended.head.split('\n')[0] ?? '' }\n`));
});

test('ends the run for the reason given and puts back the launch limit', (t) => {
  const run = makeRunWithPoint(t);
  const limit = join(run.dataDir, 'sessions', run.sessionId, 'orchestra', 'launch-limit');

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '150\n');
  recordLaunchLimit(run.dataDir, run.sessionId, '200\n');
  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '200\n');

  const ended = endRun(run, getEnding(run, 'time-limit'));

  assert.ok(ended.kind === 'ended');
  assert.deepEqual(
    [readRunState(run.dataDir, run.sessionId), readFileSync(limit, 'utf8')],
    [
      { kind: 'run', state: { ...run.state, endedAt: ENDED_AT, endReason: 'time-limit' } },
      '150\n',
    ],
  );
  assert.match(ended.head, new RegExp(`^afk run ${ run.state.runId }: time limit, `, 'u'));
});

test('ends a run through a session it went on in, for every session of the run', (t) => {
  const run = makeRunWithPoint(t);
  const { dataDir, sessionId, state } = run;
  const link = getSettingPath(dataDir, RUN_SESSION, 'second');
  const first = join(dataDir, 'sessions', sessionId, 'orchestra');
  const second = join(dataDir, 'sessions', 'second', 'orchestra');

  writeRunState(dataDir, sessionId, { ...state, launchesBefore: 5 });
  mkdirSync(dirname(link), { recursive: true });
  writeFileSync(link, JSON.stringify({ session: sessionId, runId: state.runId }));
  mkdirSync(first, { recursive: true });
  mkdirSync(second, { recursive: true });
  writeFileSync(join(first, 'launch-limit'), '100\n');
  recordLaunchLimit(dataDir, sessionId, '205\n');
  writeFileSync(join(first, 'launch-limit'), '205\n');
  writeFileSync(join(first, 'launches.log'), '+\n'.repeat(8));
  writeFileSync(join(second, 'launch-limit'), '50\n');
  recordLaunchLimit(dataDir, 'second', '197\n');
  writeFileSync(join(second, 'launch-limit'), '197\n');
  writeFileSync(join(second, 'launches.log'), '+\n'.repeat(4));

  const ended = endRun({ ...run, sessionId: 'second' }, getEnding(run, 'finished'));
  const read = readRunState(dataDir, sessionId);

  assert.equal(ended.kind, 'ended');
  assert.equal(read.kind === 'run' && read.state.endReason, 'finished');
  assert.ok(existsSync(join(state.runDirectory, 'return.md')));
  // Each limit as it was, raised by the launches of the run in that session.
  assert.equal(readFileSync(join(first, 'launch-limit'), 'utf8'), '103\n');
  assert.equal(readFileSync(join(second, 'launch-limit'), 'utf8'), '54\n');
});

test('raises the launch limit by the run\'s launches, leaving those left at the handover', (t) => {
  const run = makeRunWithPoint(t);
  const limit = join(run.dataDir, 'sessions', run.sessionId, 'orchestra', 'launch-limit');

  writeRunState(run.dataDir, run.sessionId, { ...run.state, launchesBefore: 141 });
  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '500\n');
  recordLaunchLimit(run.dataDir, run.sessionId, undefined);
  mkdirSync(join(run.dataDir, 'launches'));
  mkdirSync(join(run.dataDir, 'sessions', run.sessionId, 'orchestra'), { recursive: true });
  writeFileSync(
    join(run.dataDir, 'sessions', run.sessionId, 'orchestra', 'launches.log'),
    '+\n'.repeat(291),
  );

  endRun(run, getEnding(run, 'held'));

  assert.equal(readFileSync(limit, 'utf8'), '650\n');
});

test('leaves the launch limit the person set during the run', (t) => {
  const run = makeRunWithPoint(t);
  const limit = join(run.dataDir, 'sessions', run.sessionId, 'orchestra', 'launch-limit');

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '150\n');
  recordLaunchLimit(run.dataDir, run.sessionId, '200\n');
  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '500\n');
  mkdirSync(join(run.dataDir, 'launches'));
  mkdirSync(join(run.dataDir, 'sessions', run.sessionId, 'orchestra'), { recursive: true });
  writeFileSync(
    join(run.dataDir, 'sessions', run.sessionId, 'orchestra', 'launches.log'),
    '+\n'.repeat(40),
  );

  endRun(run, getEnding(run, 'held'));

  assert.equal(readFileSync(limit, 'utf8'), '500\n');
});

test('counts the commits since the handover in the head', (t) => {
  const run = makeRunWithPoint(t);

  writeFileSync(join(run.projectRoot, 'work.txt'), 'work\n');
  runGit(['add', 'work.txt'], run.projectRoot);
  runGit(['commit', '--quiet', '--message', 'work'], run.projectRoot);

  const ended = endRun(run, getEnding(run, 'off'));

  assert.ok(ended.kind === 'ended');
  assert.match(ended.head, /^- Commits since the handover: 1\. /mu);
});

test('removes the marker when no run is left active', (t) => {
  const run = makeRunWithPoint(t);

  endRun(run, getEnding(run, 'off'));

  assert.equal(existsSync(getActiveMarkerPath(run.pluginDataDir)), false);
});

test('keeps the marker while another session\'s run is active', (t) => {
  const run = makeRunWithPoint(t);

  writeRunState(run.dataDir, 'other', getRunState('/work/other', 'other', OTHER_START));
  endRun(run, getEnding(run, 'off'));

  assert.equal(existsSync(getActiveMarkerPath(run.pluginDataDir)), true);
});

test('removes the marker past another session\'s state beyond its deadline', (t) => {
  const run = makeRunWithPoint(t);

  writeRunState(run.dataDir, 'other', getRunState('/work/other', 'other', DEAD_START));
  endRun(run, getEnding(run, 'off'));

  assert.equal(existsSync(getActiveMarkerPath(run.pluginDataDir)), false);
});

test('keeps the marker of a run whose start held the marker\'s lock', async (t) => {
  const run = makeRunWithPoint(t);
  const marker = getActiveMarkerPath(run.pluginDataDir);
  const lock = `${ marker }.lock`;
  const prepared = join(run.dataDir, 'prepared.json');
  const other = getRunState('/work/other', 'other', OTHER_START);

  writeRunState(run.dataDir, 'other', other);
  renameSync(getRunStatePath(run.dataDir, 'other'), prepared);
  writeFileSync(lock, '');

  // Another session's run that becomes active while the lock is held, as a
  // start's state written before it takes the lock is seen by an end that
  // waits for it.
  const args = ['-e', HOLD_LOCK, prepared, getRunStatePath(run.dataDir, 'other'), lock];
  const start = spawn(process.execPath, args, { stdio: 'ignore' });
  const exited = once(start, 'exit');

  endRun(run, getEnding(run, 'off'));
  await exited;

  assert.deepEqual([existsSync(marker), existsSync(lock)], [true, false]);
});

test('ends the run and removes the marker past another state it cannot read', (t) => {
  const run = makeRunWithPoint(t);

  mkdirSync(getRunStatePath(run.dataDir, 'other'), { recursive: true });

  assert.equal(endRun(run, getEnding(run, 'off')).kind, 'ended');
  assert.equal(existsSync(getActiveMarkerPath(run.pluginDataDir)), false);
});

test('ends nothing in a session with no run or an ended run', (t) => {
  const run = makeRunWithPoint(t);
  const ended = { ...run.state, endedAt: ENDED_AT, endReason: 'finished' } as const;
  const none = endRun({ dataDir: run.dataDir, sessionId: 'nobody' }, getEnding(run, 'off'));

  writeRunState(run.dataDir, run.sessionId, ended);

  assert.deepEqual(
    [none, endRun(run, getEnding(run, 'off'))],
    [{ kind: 'none' }, { kind: 'none' }],
  );
  assert.deepEqual(readRunState(run.dataDir, run.sessionId), { kind: 'run', state: ended });
  assert.equal(existsSync(getActiveMarkerPath(run.pluginDataDir)), true);
});

test('ends nothing when the session\'s active run is not the run named', (t) => {
  const run = makeRunWithPoint(t);
  const named = endRun(run, { ...getEnding(run, 'time-limit'), runId: 'an-older-run' });
  const same = endRun(run, { ...getEnding(run, 'time-limit'), runId: run.state.runId });

  assert.deepEqual([named, same.kind], [{ kind: 'none' }, 'ended']);
  assert.deepEqual(
    readRunState(run.dataDir, run.sessionId),
    { kind: 'run', state: { ...run.state, endedAt: ENDED_AT, endReason: 'time-limit' } },
  );
});

test('reads the launches in the report from the state directory the marker named', (t) => {
  const run = makeRunWithPoint(t);
  // Another configuration directory, which resolves to another profile.
  const env = { ...process.env, CLAUDE_CONFIG_DIR: makeTempDir(t) };

  writeFileSync(getActiveMarkerPath(run.pluginDataDir), `${ run.dataDir }\n`);
  recordAgentRow(run.dataDir, {
    time: run.state.startedAt,
    hook: 'launch',
    sessionId: run.sessionId,
    subject: 'orchestra:finisher',
    allowed: true,
    reason: '',
    description: '[deep] S1 build a',
    toolUseId: 'toolu_1',
    promptId: undefined,
    model: undefined,
    effort: undefined,
    callerId: undefined,
  });
  // An end after the launch, since the report counts launches up to the end.
  const time = new Date(Date.parse(run.state.startedAt) + 60 * 1000).toISOString();
  const ended = endRun(run, { ...getEnding(run, 'time-limit'), time, env });

  assert.ok(ended.kind === 'ended');
  assert.ok(ended.head.split('\n')
    .includes('- Launches by agent type since the handover: 1 orchestra:finisher.'));
  assert.equal(existsSync(getActiveMarkerPath(run.pluginDataDir)), false);
});

test('names an unreadable run state and ends nothing', (t) => {
  const run = makeRunWithPoint(t);
  const path = getRunStatePath(run.dataDir, run.sessionId);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '{');

  assert.deepEqual(endRun(run, getEnding(run, 'off')), { kind: 'invalid', path });
});

test('ends the run when its report cannot be written, with the cause', (t) => {
  const run = makeAfkRun(t);
  const ended = endRun(run, getEnding(run, 'off'));

  assert.ok(ended.kind === 'unreported');
  assert.match(ended.cause, /refs\.json/u);
  assert.deepEqual(
    readRunState(run.dataDir, run.sessionId),
    { kind: 'run', state: { ...run.state, endedAt: ENDED_AT, endReason: 'off' } },
  );
});

// An active run with its restore point recorded and the marker that a run is
// active on the machine.
function makeRunWithPoint(t: TestContext): AfkRun {
  const run = makeAfkRun(t, { files: [{ path: 'tracked.txt', text: 'start\n' }] });
  const marker = getActiveMarkerPath(run.pluginDataDir);

  writeRestorePoint(
    run.state.runDirectory,
    recordRestorePoint(run.projectRoot, getRestorePointRef(run.state.runId)),
  );
  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, '');

  return run;
}

// An end of the run at ENDED_AT for the reason, with git run in the test's
// environment.
function getEnding(run: AfkRun, endReason: EndReason): RunEnding {
  return { pluginDataDir: run.pluginDataDir, time: ENDED_AT, endReason, env: process.env };
}
