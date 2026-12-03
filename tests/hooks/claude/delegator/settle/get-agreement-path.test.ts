import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getAgreementPath,
} from '../../../../../hooks/claude/delegator/settle/get-agreement-path.ts';

test('names agreement.md in the plan directory of the month and topic', () => {
  assert.equal(
    getAgreementPath('/work/app', '2026-12/autonomous-work_discussion-mode'),
    '/work/app/.yapus/plans/2026-12/autonomous-work_discussion-mode/agreement.md',
  );
});
