import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isMasterPlan } from '../../../../../hooks/claude/delegator/plans/find-master-plan.ts';

test('reads a plan with a Sub-plans heading as a master plan', () => {
  assert.equal(isMasterPlan('# work\n\n## Goal\n\nAll.\n\n## Sub-plans  \n\n| Id |\n'), true);
});

test('reads a plan with Slices and no Sub-plans heading as no master plan', () => {
  assert.equal(isMasterPlan('# work\n\n## Slices\n\nThe Sub-plans of ## Sub-plans.\n'), false);
});
