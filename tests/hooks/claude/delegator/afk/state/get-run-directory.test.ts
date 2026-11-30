import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getAfkDirectory,
  getRunDirectory,
  getRunId,
} from '../../../../../../hooks/claude/delegator/afk/state/get-run-directory.ts';

test('names the directory of runs under .yapus in the project root', () => {
  assert.equal(getAfkDirectory('/work/app'), '/work/app/.yapus/afk');
});

test('names the run id by the UTC date and clock of the start', () => {
  assert.equal(getRunId('2026-11-30T11:23:04.539Z'), '2026-11-30T11-23-04Z');
});

test('names the run directory by the month, the UTC stamp and the session', () => {
  assert.equal(
    getRunDirectory('/work/app', 'a-b', '2027-01-02T03:04:05.678Z'),
    '/work/app/.yapus/afk/2027-01/02T03-04-05Z_a-b',
  );
});
