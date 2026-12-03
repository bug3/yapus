import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isMasterPlan,
  readSubPlansSection,
} from '../../../../../hooks/claude/delegator/plans/find-master-plan.ts';

test('reads a plan with a Sub-plans heading as a master plan', () => {
  assert.equal(isMasterPlan('# work\n\n## Goal\n\nAll.\n\n## Sub-plans  \n\n| Id |\n'), true);
});

test('reads a plan with Slices and no Sub-plans heading as no master plan', () => {
  assert.equal(isMasterPlan('# work\n\n## Slices\n\nThe Sub-plans of ## Sub-plans.\n'), false);
});

test('ignores a Sub-plans heading inside a code fence', () => {
  assert.deepEqual(
    [
      isMasterPlan('# work\n\n```markdown\n## Sub-plans\n```\n\n## Slices\n'),
      isMasterPlan('# work\n\n~~~~\n```\n## Sub-plans\n~~~~\n\n## Slices\n'),
    ],
    [false, false],
  );
});

test('reads the Sub-plans section under the heading outside a code fence', () => {
  const text = [
    '# work',
    '```',
    '## Sub-plans',
    '| fenced |',
    '```',
    '## Sub-plans',
    '| SP1 |',
    '```',
    '## Example',
    '```',
    '| SP2 |',
    '## Risks',
    '| R1 |',
  ].join('\n');

  assert.deepEqual(
    readSubPlansSection(text),
    ['| SP1 |', '```', '## Example', '```', '| SP2 |'],
  );
});
