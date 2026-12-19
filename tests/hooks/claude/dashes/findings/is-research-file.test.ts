import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isResearchFile } from '../../../../../hooks/shared/ordo/is-research-file.ts';

const ROOT = '/r';

test('treats a digest of 8 hex digits in a topic\'s research folder as a research file', () => {
  assert.equal(isResearchFile('/r/.yapus/plans/2026-12/t/research/83aa1d54.md', ROOT), true);
});

test('does not treat a research folder of a plan store nested in another folder as one', () => {
  assert.equal(isResearchFile('/r/docs/.yapus/plans/2026-12/t/research/83aa1d54.md', ROOT), false);
});

test('does not treat a research folder of a plans folder outside .yapus as one', () => {
  assert.equal(isResearchFile('/r/docs/plans/2026-12/t/research/83aa1d54.md', ROOT), false);
});

test('does not treat a digest of 7 digits as a research file', () => {
  assert.equal(isResearchFile('/r/.yapus/plans/2026-12/t/research/83aa1d5.md', ROOT), false);
});

test('does not treat an upper-case digest as a research file', () => {
  assert.equal(isResearchFile('/r/.yapus/plans/2026-12/t/research/83AA1D54.md', ROOT), false);
});

test('does not treat a research folder of a nested plan as one', () => {
  assert.equal(
    isResearchFile('/r/.yapus/plans/2026-12/t/sub-plans/p/research/83aa1d54.md', ROOT),
    false,
  );
});

test('does not treat a research file of another root as one', () => {
  assert.equal(isResearchFile('/s/.yapus/plans/2026-12/t/research/83aa1d54.md', ROOT), false);
});

test('does not treat a relative path as a research file', () => {
  assert.equal(isResearchFile('.yapus/plans/2026-12/t/research/83aa1d54.md', ROOT), false);
});
