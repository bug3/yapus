import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  countStopFailures,
  readStopFailures,
  resetStopFailures,
} from '../../../../../../hooks/claude/autonomia/afk/wake/count-stop-failures.ts';
import type { Target } from '../../../../../../hooks/shared/settings/get-target.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const SESSION_ID = 's1';
const RUN_ID = 'r1';
const OTHER_RUN_ID = 'r2';
const FAILED_AT = '2026-12-18T10:00:00.000Z';
// Within the minute a wake of the first failure waits.
const LATER_FAILED_AT = '2026-12-18T10:00:40.000Z';

test('writes the first failure of a run as 1 beside the run state', (t) => {
  const target = makeTarget(t);
  const failures = countStopFailures(target, RUN_ID, FAILED_AT);

  assert.equal(failures, 1);
  assert.equal(
    readFileSync(getFailuresPath(target), 'utf8'),
    '{"runId":"r1","failures":1,"failedAt":"2026-12-18T10:00:00.000Z"}\n',
  );
});

test('adds each failure of the same run to its count', (t) => {
  const target = makeTarget(t);

  assert.deepEqual(
    [
      countStopFailures(target, RUN_ID, FAILED_AT),
      countStopFailures(target, RUN_ID, LATER_FAILED_AT),
    ],
    [1, 2],
  );
  assert.deepEqual(
    readStopFailures(target),
    { runId: RUN_ID, failures: 2, failedAt: LATER_FAILED_AT },
  );
});

test('starts the count at 1 for another run id', (t) => {
  const target = makeTarget(t);

  countStopFailures(target, RUN_ID, FAILED_AT);
  countStopFailures(target, RUN_ID, FAILED_AT);

  assert.equal(countStopFailures(target, OTHER_RUN_ID, FAILED_AT), 1);
  assert.deepEqual(
    readStopFailures(target),
    { runId: OTHER_RUN_ID, failures: 1, failedAt: FAILED_AT },
  );
});

test('starts the count at 1 after a reset between two failures', (t) => {
  const target = makeTarget(t);

  countStopFailures(target, RUN_ID, FAILED_AT);
  resetStopFailures(target);

  assert.equal(countStopFailures(target, RUN_ID, FAILED_AT), 1);
});

test('tells a first failure after a reset from the first failure before it', (t) => {
  const target = makeTarget(t);

  countStopFailures(target, RUN_ID, FAILED_AT);
  const beforeReset = readStopFailures(target);

  resetStopFailures(target);
  countStopFailures(target, RUN_ID, LATER_FAILED_AT);

  assert.deepEqual([beforeReset, readStopFailures(target)], [
    { runId: RUN_ID, failures: 1, failedAt: FAILED_AT },
    { runId: RUN_ID, failures: 1, failedAt: LATER_FAILED_AT },
  ]);
});

test('starts the count at 1 over a file that holds no count', (t) => {
  const target = makeTarget(t);

  mkdirSync(dirname(getFailuresPath(target)), { recursive: true });
  writeFileSync(getFailuresPath(target), '{"runId":"r1","failures":0}\n');

  assert.equal(countStopFailures(target, RUN_ID, FAILED_AT), 1);
});

test('returns no count when the file cannot be read', (t) => {
  const target = makeTarget(t);

  // A directory in place of the count makes its read throw EISDIR.
  mkdirSync(getFailuresPath(target), { recursive: true });

  assert.equal(countStopFailures(target, RUN_ID, FAILED_AT), undefined);
});

test('reads no count when the session has none', (t) => {
  assert.equal(readStopFailures(makeTarget(t)), undefined);
});

test('reads no count from a file not of its form', (t) => {
  const target = makeTarget(t);

  mkdirSync(dirname(getFailuresPath(target)), { recursive: true });
  writeFileSync(getFailuresPath(target), '{"runId":"r1"');

  assert.equal(readStopFailures(target), undefined);
});

test('throws on a read of a count file that cannot be read', (t) => {
  const target = makeTarget(t);

  mkdirSync(getFailuresPath(target), { recursive: true });

  assert.throws(() => readStopFailures(target), { code: 'EISDIR' });
});

test('removes the count at a reset', (t) => {
  const target = makeTarget(t);

  countStopFailures(target, RUN_ID, FAILED_AT);
  resetStopFailures(target);

  assert.equal(existsSync(getFailuresPath(target)), false);
});

test('leaves a count it cannot remove without throwing', (t) => {
  const target = makeTarget(t);
  const path = getFailuresPath(target);

  // A directory holding a file in place of the count makes its removal throw.
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'file'), '');
  resetStopFailures(target);

  assert.equal(existsSync(path), true);
});

function makeTarget(t: TestContext): Target {
  return { dataDir: makeTempDir(t), sessionId: SESSION_ID };
}

// The path M2's harness copies the count from.
function getFailuresPath({ dataDir, sessionId }: Target): string {
  return join(dataDir, 'sessions', sessionId, 'autonomia', 'afk-stop-failures.json');
}
