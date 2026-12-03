import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getAgreementPath,
} from '../../../../../hooks/claude/delegator/discussion/get-agreement-path.ts';

test('names agreement.md in the plan directory of the month and topic', () => {
  assert.equal(
    getAgreementPath('/work/app', '2026-12/autonomous-work_discussion'),
    '/work/app/.yapus/plans/2026-12/autonomous-work_discussion/agreement.md',
  );
});
