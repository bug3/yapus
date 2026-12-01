import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getRestorePointRef,
} from '../../../../../../hooks/claude/delegator/afk/restore-point/get-restore-point-ref.ts';

test('puts the run id under refs/yapus/afk/', () => {
  assert.equal(getRestorePointRef('2026-11-30T11-23-04Z'), 'refs/yapus/afk/2026-11-30T11-23-04Z');
});
