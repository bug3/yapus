import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getBoundPlan,
  readPlanCriteria,
} from '../../../../../../hooks/claude/autonomia/afk/finish/read-plan-criteria.ts';
import type {
  FinishList,
} from '../../../../../../hooks/claude/shared/afk/state/finish-limits.ts';
import type {
  PlanSource,
  RunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { getRunState, SESSION_ID } from '../../../shared/afk/helpers/make-afk-run.ts';

const PLAN = '2026-11/some-topic';
const PLAN_TEXT = [
  '# some-topic',
  '',
  '## Decisions',
  '',
  '- A9. not a criterion, outside Acceptance',
  '',
  '## Acceptance',
  '',
  'Criteria:',
  '',
  '- A1. The first.',
  '- A2a. A lettered one.',
  '  - A7. an indented line',
  '- A12. The last.',
  '',
  '## Slices',
  '',
  '- A13. after the section',
  '',
].join('\n');

test('reads the criteria ids of the Acceptance section in order', () => {
  assert.deepEqual(readPlanCriteria(PLAN_TEXT), ['A1', 'A2a', 'A12']);
});

test('reads no criteria when the plan has no plan.md', (t) => {
  assert.deepEqual(getBoundPlan(getState(makeTempDir(t), 'prompt-log'), undefined), {
    plan: PLAN,
    text: undefined,
    criteria: [],
  });
});

test('binds a candidate plan only once an item names one of its criteria', (t) => {
  const projectRoot = makeTempDir(t);
  const state = getState(projectRoot, 'candidate');

  writePlan(projectRoot);

  assert.deepEqual(
    [
      getBoundPlan(state, undefined)?.plan,
      getBoundPlan(state, getList('A9'))?.plan,
      getBoundPlan(state, getList('A12'))?.plan,
      getBoundPlan({ ...state, planSource: 'prompt-log' }, undefined)?.plan,
    ],
    [undefined, undefined, PLAN, PLAN],
  );
});

test('returns the criteria of the plan it binds', (t) => {
  const projectRoot = makeTempDir(t);

  writePlan(projectRoot);

  assert.deepEqual(getBoundPlan(getState(projectRoot, 'candidate'), getList('A12')), {
    plan: PLAN,
    text: PLAN_TEXT,
    criteria: ['A1', 'A2a', 'A12'],
  });
});

// The state of a run on PLAN from the source.
function getState(projectRoot: string, planSource: PlanSource): RunState {
  return {
    ...getRunState(projectRoot, SESSION_ID, '2026-11-30T12:00:00.000Z'),
    plan: PLAN,
    planSource,
  };
}

function writePlan(projectRoot: string): void {
  const directory = join(projectRoot, '.yapus', 'plans', PLAN);

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'plan.md'), PLAN_TEXT);
}

// A finish list of one command item that names the criterion.
function getList(criterion: string): FinishList {
  return {
    items: [{
      id: 'F1',
      text: 'The check passes.',
      criterion,
      check: { kind: 'command', command: 'true', limitSeconds: 600 },
    }],
    fences: [],
  };
}
