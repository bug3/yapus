import assert from 'node:assert/strict';
import { test } from 'node:test';
import { config } from '../../../docs/.vitepress/config.ts';

const DESCRIBED_BY = ['link', { rel: 'describedby', href: '/llms.txt' }];
const OWN_HEAD = ['meta', { name: 'robots', content: 'noindex' }];

test('writes both head links into the page data of a section page after its own head', () => {
  const { frontmatter } = config.transformPageData({
    relativePath: 'quick-start.md',
    frontmatter: { title: 'Quick Start', head: [OWN_HEAD] },
  });

  assert.equal(frontmatter.title, 'Quick Start');
  assert.deepEqual(frontmatter.head, [
    OWN_HEAD,
    DESCRIBED_BY,
    ['link', { rel: 'alternate', type: 'text/markdown', href: '/quick-start.md' }],
  ]);
});

test('writes both head links into the page data of a standard page', () => {
  const { frontmatter } = config.transformPageData({
    relativePath: 'standards/GIT.md',
    frontmatter: { title: 'GIT' },
  });

  assert.equal(frontmatter.title, 'GIT');
  assert.deepEqual(frontmatter.head, [
    DESCRIBED_BY,
    ['link', { rel: 'alternate', type: 'text/markdown', href: '/standards/GIT.md' }],
  ]);
});
