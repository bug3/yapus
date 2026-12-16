import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDecisionArgs } from '../../../hooks/shared/decisions/parse-decision-args.ts';
import { getPlanFile } from '../../../hooks/shared/plan-link/get-plan-file.ts';
import { BUDGET_CHARACTERS, CUT_CHARACTERS } from '../../../hooks/shared/recall/format-recall.ts';
import { MAX_PLANS } from '../../../hooks/shared/sessions/read-plans.ts';

test('keeps the Claude recall limits and typed decision form for both clients', () => {
  assert.deepEqual([BUDGET_CHARACTERS, CUT_CHARACTERS, MAX_PLANS], [5400, 2000, 5]);
  assert.equal(parseDecisionArgs(['agree', '--choice', 'text']).kind, 'no-quote');
  assert.equal(parseDecisionArgs(['correct', '--choice', 'a', '--quote', 'a']).kind, 'request');
  assert.equal(getPlanFile('/a', '/b/.yapus/plans/2026-12/topic/plan.md'), undefined);
  assert.equal(getPlanFile('/a', '/a/.yapus/plans/2026-12/topic/plan.md')?.plan, '2026-12/topic');
});
