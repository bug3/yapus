import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { toMarkdown } from '../../../docs/.vitepress/llms/to-markdown.ts';

// The fixtures stand where the site's pages and the README stand: a page under
// docs/ includes ../README.md, a standards page includes ../../standards/.
const ROOT = mkdtempSync(join(tmpdir(), 'yapus-to-markdown-'));
const PAGE = join(ROOT, 'docs', 'page.md');
const STANDARD_PAGE = join(ROOT, 'docs', 'standards', 'GIT.md');

after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

writeFixture('README.md', [
  '# yapus',
  '',
  '<!-- #region plugins -->',
  'The plugins.',
  '<!-- #endregion plugins -->',
  '',
  '<!-- #region features -->',
  'The features.',
  '<!--@include: ./NOTE.md-->',
  '<!-- #endregion features -->',
  '',
].join('\n'));
writeFixture('NOTE.md', ['---', 'title: Note', '---', '', 'A note.', ''].join('\n'));
writeFixture('standards/GIT.md', [
  '---',
  'paths:',
  '  - "hooks/shared/catalogs/scopes.json"',
  '---',
  '',
  '# Git',
  '',
  '<!-- #region rules -->',
  '## GIT-1. A rule.',
  '<!-- #endregion rules -->',
  '',
].join('\n'));

test('drops the front matter of the page', () => {
  assert.equal(toMarkdown('---\ntitle: Page\n---\n\n# Page\n', PAGE), '# Page\n');
});

test('keeps a page without front matter as written', () => {
  assert.equal(toMarkdown('# Page\n\n[Home](/)\n', PAGE), '# Page\n\n[Home](/)\n');
});

test('replaces a region include with the region alone', () => {
  assert.equal(toMarkdown('<!--@include: ../README.md#plugins-->\n', PAGE), 'The plugins.\n');
});

test('resolves an include inside included text from the included file', () => {
  assert.equal(
    toMarkdown('<!--@include: ../README.md#features-->\n', PAGE),
    'The features.\nA note.\n\n',
  );
});

test('replaces a file include with the file, its front matter and markers dropped', () => {
  assert.equal(
    toMarkdown('<!--@include: ../../standards/GIT.md-->', STANDARD_PAGE),
    '# Git\n\n## GIT-1. A rule.\n',
  );
});

test('throws on an include of a missing file', () => {
  assert.throws(() => toMarkdown('<!--@include: ../MISSING.md-->\n', PAGE), /ENOENT/u);
});

test('throws on an include of a missing region', () => {
  assert.throws(
    () => toMarkdown('<!--@include: ../README.md#install-->\n', PAGE),
    /has no region install/u,
  );
});

function writeFixture(path: string, content: string): void {
  const file = join(ROOT, path);

  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}
