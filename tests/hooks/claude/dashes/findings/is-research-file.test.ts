import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isResearchFile } from '../../../../../hooks/claude/dashes/findings/is-research-file.ts';

test('treats research_ with a digest of 8 hex digits as a research file', () => {
  assert.equal(isResearchFile('/r/.yapus/plans/2026-12/topic/research_83aa1d54.md'), true);
});

test('does not treat a digest of 7 digits as a research file', () => {
  assert.equal(isResearchFile('/r/research_83aa1d5.md'), false);
});

test('does not treat an upper-case digest as a research file', () => {
  assert.equal(isResearchFile('/r/research_83AA1D54.md'), false);
});

test('does not treat a name with text before research_ as a research file', () => {
  assert.equal(isResearchFile('/r/notes_research_83aa1d54.md'), false);
});

test('does not treat a file under a directory with a research file name as one', () => {
  assert.equal(isResearchFile('/r/research_83aa1d54.md/a.md'), false);
});
