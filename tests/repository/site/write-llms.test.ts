import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { LLMS_FILE, writeLlms } from '../../../docs/.vitepress/llms/write-llms.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'yapus-write-llms-'));
const SITE = { title: 'Site', description: 'A site.' };
const ADDRESS = 'https://example.test';
const INSTALL = '```text\n/plugin install x --marketplace y\n```';
const REQUIREMENTS = 'Requires Node.\n\nRequires git.';
const EMPTY_REGION = /empty install or requirements region/u;

after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

test('puts every paragraph of the README\'s requirements region into llms.txt', () => {
  const llms = writeLlmsFrom('two-paragraphs', getReadme([]));

  assert.ok(llms.includes(REQUIREMENTS), llms);
});

test('reads no include of the README outside its regions', () => {
  const readme = getReadme(['<!--@include: ./MISSING.md-->', '']);

  assert.doesNotThrow(() => writeLlmsFrom('outside-include', readme));
});

test('fails when the README\'s install region is empty', () => {
  const readme = getReadme([]).replace(`${ INSTALL }\n`, '');

  assert.throws(() => writeLlmsFrom('empty-install', readme), EMPTY_REGION);
});

test('fails when the README\'s requirements region is blank', () => {
  const readme = getReadme([]).replace(REQUIREMENTS, '  ');

  assert.throws(() => writeLlmsFrom('blank-requirements', readme), EMPTY_REGION);
});

// A README with the regions llms.txt reads, the lines `before` above them.
function getReadme(before: readonly string[]): string {
  return [
    '# Fixture',
    '',
    ...before,
    '<!-- #region plugins -->',
    'The plugins.',
    '<!-- #endregion plugins -->',
    '',
    '## Quick Start',
    '',
    '<!-- #region install -->',
    INSTALL,
    '<!-- #endregion install -->',
    '',
    '## Requirements',
    '',
    '<!-- #region requirements -->',
    REQUIREMENTS,
    '<!-- #endregion requirements -->',
    '',
  ].join('\n');
}

// Runs writeLlms on a source directory whose README is `readme`, as the
// site's README stands beside docs/, and returns the llms.txt it writes.
function writeLlmsFrom(name: string, readme: string): string {
  const root = join(ROOT, name);
  const srcDir = join(root, 'docs');
  const outDir = join(root, 'out');

  mkdirSync(srcDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(root, 'README.md'), readme);
  writeLlms({ srcDir, outDir, site: SITE }, ADDRESS, []);

  return readFileSync(join(outDir, LLMS_FILE), 'utf8');
}
