import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  findMasterPlan,
  isMasterPlan,
  readPlanSection,
  readSubPlansSection,
} from '../../../../../hooks/claude/autonomia/plans/find-master-plan.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

test('reads a master plan it cannot read as none', (t) => {
  const folderPlans = makeTempDir(t);
  const filePlans = makeTempDir(t);

  // plan.md is a folder in one, and the master topic a file in the other.
  mkdirSync(join(folderPlans, '2026-11', 'big-work', 'plan.md'), { recursive: true });
  mkdirSync(join(filePlans, '2026-11'));
  writeFileSync(join(filePlans, '2026-11', 'big-work'), '## Sub-plans\n\nsub-plans/afk\n');

  assert.deepEqual(
    [
      findMasterPlan(folderPlans, '2026-11/big-work/sub-plans/afk'),
      findMasterPlan(filePlans, '2026-11/big-work/sub-plans/afk'),
    ],
    [{ kind: 'none' }, { kind: 'none' }],
  );
});

test('finds the master plan whose Sub-plans section names the part', (t) => {
  const plans = makeTempDir(t);

  mkdirSync(join(plans, '2026-11', 'big-work'), { recursive: true });
  writeFileSync(
    join(plans, '2026-11', 'big-work', 'plan.md'),
    '## Sub-plans\n\n| SP1 | `sub-plans/afk/plan.md` |\n| SP2 | sub-plans/run/ |\n'
      + '| SP3 | `.yapus/plans/2026-11/big-work/sub-plans/full/` |\n| SP4 | ./sub-plans/dot |\n'
      + 'See sub-plans/end.\n| SP5 | `evidence/sub-plans/other` |\n'
      + '| SP6 | `.yapus/plans/2026-10/big-work/sub-plans/month/` |\n',
  );

  assert.deepEqual(
    [
      findMasterPlan(plans, '2026-11/big-work/sub-plans/afk'),
      findMasterPlan(plans, '2026-11/big-work/sub-plans/run'),
      findMasterPlan(plans, '2026-11/big-work/sub-plans/full'),
      findMasterPlan(plans, '2026-11/big-work/sub-plans/dot'),
      findMasterPlan(plans, '2026-11/big-work/sub-plans/end'),
      findMasterPlan(plans, '2026-11/big-work/sub-plans/af'),
      findMasterPlan(plans, '2026-11/big-work/sub-plans/other'),
      findMasterPlan(plans, '2026-11/big-work/sub-plans/month'),
    ],
    [
      { kind: 'master', plan: '2026-11/big-work' },
      { kind: 'master', plan: '2026-11/big-work' },
      { kind: 'master', plan: '2026-11/big-work' },
      { kind: 'master', plan: '2026-11/big-work' },
      { kind: 'master', plan: '2026-11/big-work' },
      { kind: 'none' },
      { kind: 'none' },
      { kind: 'none' },
    ],
  );
});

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
    ['| SP1 |', '| SP2 |'],
  );
});

test('leaves out fenced lines inside the Sub-plans section', () => {
  const text = [
    '## Sub-plans',
    '',
    '```markdown',
    '| Id | Branch |',
    '|---|---|',
    '| SP0 | `feat/example` |',
    '```',
    '',
    '| Id | Branch |',
    '|---|---|',
    '| SP1 | `feat/x-a` |',
  ].join('\n');

  assert.deepEqual(
    readSubPlansSection(text),
    ['', '', '| Id | Branch |', '|---|---|', '| SP1 | `feat/x-a` |'],
  );
});

test('reads the section under any heading outside a code fence', () => {
  const text = [
    '# work',
    '~~~',
    '## Status',
    '| fenced |',
    '~~~',
    '## Status  ',
    '| S1 | done |',
    '## Slices',
    '| S2 |',
  ].join('\n');

  assert.deepEqual(
    [readPlanSection(text, '## Status'), readPlanSection(text, '## Risks')],
    [['| S1 | done |'], []],
  );
});

test('reads no Sub-plans section from a plan without its heading', () => {
  const text = ['# work', '', '## Slices', '', '| Id | Branch |', '| S1 | `x-a` |'].join('\n');

  assert.deepEqual(readSubPlansSection(text), []);
});
