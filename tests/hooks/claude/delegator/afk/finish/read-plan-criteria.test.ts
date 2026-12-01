import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  readPlanCriteria,
} from '../../../../../../hooks/claude/delegator/afk/finish/read-plan-criteria.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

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

test('reads the criteria ids of the Acceptance section in order', (t) => {
  const projectRoot = makeTempDir(t);
  const directory = join(projectRoot, '.yapus', 'plans', PLAN);

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'plan.md'), PLAN_TEXT);

  assert.deepEqual(readPlanCriteria(projectRoot, PLAN), ['A1', 'A2a', 'A12']);
});

test('reads no criteria when the plan has no plan.md', (t) => {
  assert.deepEqual(readPlanCriteria(makeTempDir(t), PLAN), []);
});
