import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getDashLines } from '../../../hooks/shared/ordo/get-dash-lines.ts';
import { isMarkdown } from '../../../hooks/shared/ordo/is-markdown.ts';
import { isResearchFile } from '../../../hooks/shared/ordo/is-research-file.ts';
import { renderStandard } from '../../../hooks/shared/ordo/render-standard.ts';

test('keeps adopter globs and drops only the mapped entries from the head', () => {
  const pattern = 'hooks/**';
  const head = '---\npaths:\n  - "hooks/**"\n  - "**/*.ts"\n---\n';
  const body = '  - "hooks/**"\n';

  assert.equal(renderStandard(head + body, { map: { [pattern]: false } }),
    `---\npaths:\n  - "**/*.ts"\n---\n${ body }`);
});

test('shares the Claude Markdown dash and exact digest rules', () => {
  assert.equal(isMarkdown('intro.MARKDOWN'), true);
  assert.equal(isMarkdown('intro.ts'), false);
  assert.equal(isResearchFile('a/research_cafef00d.md'), true);
  assert.equal(isResearchFile('research_CAFEF00D.md'), false);
  assert.deepEqual(getDashLines('a-b\n\u2014\u2014'), [{ line: 2, dashes: [0x2014] }]);
});
