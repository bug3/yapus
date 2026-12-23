import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { dashViolation } from '../../../hooks/codex/ordo/paths/dash-violation.ts';
import { getDashLines } from '../../../hooks/shared/ordo/get-dash-lines.ts';
import { isMarkdown } from '../../../hooks/shared/ordo/is-markdown.ts';
import { isResearchFile } from '../../../hooks/shared/ordo/is-research-file.ts';
import { renderStandard } from '../../../hooks/shared/ordo/render-standard.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';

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
  assert.equal(isResearchFile('/r/.yapus/plans/2026-12/t/research/cafef00d.md', '/r'), true);
  assert.equal(isResearchFile('/r/.yapus/plans/2026-12/t/research/CAFEF00D.md', '/r'), false);
  assert.deepEqual(getDashLines('a-b\n\u2014\u2014'), [{ line: 2, dashes: [0x2014] }]);
});

test('exempts a research file of the project\'s plan store, read from the hook\'s cwd', () => {
  const patch = (after: string) => [
    { before: after, after, added: ['a \u2014 b'], isAdded: false, isDeleted: false },
  ];

  assert.equal(dashViolation(patch('.yapus/plans/2026-12/t/research/83aa1d54.md'), '/r', '/r'),
    undefined);
  assert.match(
    dashViolation(patch('docs/.yapus/plans/2026-12/t/research/83aa1d54.md'), '/r', '/r') ?? '',
    /U\+2014/u,
  );
  assert.match(dashViolation(patch('docs/plans/2026-12/t/research/83aa1d54.md'), '/r', '/r') ?? '',
    /U\+2014/u);
});

test('reads a research path from a subdirectory and a linked cwd against the real root', (t) => {
  const root = realpathSync(makeTempDir(t));
  const link = join(makeTempDir(t), 'link');
  const file = '.yapus/plans/2026-12/t/research/83aa1d54.md';
  const patch = (after: string) => [
    { before: after, after, added: ['a \u2014 b'], isAdded: false, isDeleted: false },
  ];

  mkdirSync(join(root, 'docs'));
  symlinkSync(root, link);
  assert.equal(dashViolation(patch(`../${ file }`), root, join(root, 'docs')), undefined);
  assert.equal(dashViolation(patch(file), root, link), undefined);
  assert.match(dashViolation(patch(file), root, join(root, 'docs')) ?? '', /U\+2014/u);
});
