import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { after, test } from 'node:test';
import { toAgentInstall } from '../../../docs/.vitepress/llms/write-llms.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
// Resolved as Node does, so a git worktree under the checkout, which has no
// node_modules of its own, builds the site with the checkout's.
const PACKAGE = dirname(createRequire(import.meta.url).resolve('vitepress/package.json'));
const VITEPRESS = join(PACKAGE, 'bin', 'vitepress.js');
const BUILD_TIMEOUT_MS = 120000;
// What VitePress writes under docs/.vitepress.
const BUILD_LEFTOVERS: readonly string[] = ['.temp', 'cache', 'dist'];
const HOME_PAGE = 'index.html';
const NOT_FOUND_PAGE = '404.html';
const LLMS = 'llms.txt';
const DESCRIBED_BY = `<link rel="describedby" href="/${ LLMS }">`;
const PAGE_EXTENSION = /\.html$/u;
const COPY_EXTENSION = '.md';
const COPY_END = /\.md$/u;
// A line of llms.txt that links a page's copy: the copy's path on the site
// and the note, absent when the page has none.
const LLMS_LINE = /^- \[[^\]]*\]\(https:\/\/yapus\.dev\/([^)]+\.md)\)(?:: (.+))?$/gmu;
const META_DESCRIPTION = /(?<=<meta name="description" content=")[^"]*/u;
const SECTION_PAGES: readonly string[] = [
  HOME_PAGE,
  'quick-start.html',
  'codex.html',
  'ordo.html',
  'orchestra.html',
  'memento.html',
  'contextus.html',
  'autonomia.html',
  'from-delegator.html',
];
const HEADING_2_ID = /<h2 id="([^"]+)"/gu;
const HEADING_1_ID = '<h1 id=';
const INTERNAL_ADDRESS = /(?<=href=")\/[^"#]*/gu;
const DIRECTORY_END = /\/$/u;
// The hero text, the tagline and the description, as the home page holds them.
const HOME_LINES: readonly RegExp[] = [
  /(?<=<span class="text"[^>]*>)[^<]+/u,
  /(?<=<p class="tagline"[^>]*>)[^<]+/u,
  /(?<=<meta name="description" content=")[^"]+/u,
];
const LOGO = 'logo.svg';
const README_LOGO = `docs/public/${ LOGO }`;
// The nav logo and the favicon link, as the home page holds them.
const LOGO_TAGS: readonly RegExp[] = [
  /<img class="[^"]*\blogo\b[^"]*" src="\/logo\.svg"/u,
  /<link rel="icon"[^>]*href="\/logo\.svg"/u,
];
// An address of the site in the README: the page's path, absent for the home
// page, and the fragment when the address has one.
const README_SITE_ADDRESS = /https:\/\/yapus\.dev(?:\/([^\s#)"<>`]+))?\/?(?:#([^\s)"<>`]+))?/gu;
const README = join(ROOT, 'README.md');
const FENCED_BLOCK = /^```.*\n[\s\S]*?^```$/mu;
const PLACEHOLDERS: readonly string[] = ['{install}', '{agent-install}', '{requirements}'];
const QUICK_START_COPY = 'quick-start.md';
const FOR_AGENTS = join(ROOT, 'docs', '.vitepress', 'llms', 'for-agents.md');
const FOR_AGENTS_MAX_LINES = 30;
// The README's install line as the person types it in a session, and what it
// installs.
const SESSION_INSTALL = /^\/plugin install (.+)$/mu;
// The sentences of the block for agents that introduce the line an agent runs
// in its shell and the line the person types in a session.
const SHELL_LINE_SENTENCE = 'install yapus from your shell:';
const SESSION_LINE_SENTENCE = 'keep the user scope:';
// The first line of a fenced block that opens right after a sentence.
const BLOCK_LINE = /^\n\n```.*\n(.*)\n/u;

interface LlmsLine {
  readonly copy: string;
  readonly note: string | undefined;
}

interface ReadmeLink {
  readonly address: string;
  readonly file: string;
  readonly fragment: string | undefined;
}

// One build serves every test in the file. It builds a copy of the site's
// sources, since VitePress writes docs/.vitepress/.temp beside them and names
// no option for another place, so two runs in one checkout would delete each
// other's files.
const SITE_DIR = mkdtempSync(join(tmpdir(), 'yapus-site-'));
const OUT_DIR = join(SITE_DIR, 'out');

copySources();

const build = spawnSync(process.execPath, [VITEPRESS, 'build', 'docs', '--outDir', OUT_DIR], {
  cwd: SITE_DIR,
  encoding: 'utf8',
  timeout: BUILD_TIMEOUT_MS,
});

after(() => {
  rmSync(SITE_DIR, { recursive: true, force: true });
});

test('builds the site with exit code 0', () => {
  assert.equal(build.status, 0, build.stderr);
});

test('builds the section pages and one page per standard', () => {
  const pages = readdirSync(OUT_DIR, { encoding: 'utf8', recursive: true })
    .filter((path) => path.endsWith('.html') && path !== NOT_FOUND_PAGE)
    .sort();

  assert.deepEqual(pages, getPages().sort());
});

test('gives each section page its own section alone', () => {
  const sections = SECTION_PAGES
    .map((page) => readPage(page).matchAll(HEADING_2_ID))
    .map((matches) => [...matches].map((match) => match[1]));

  assert.deepEqual(sections, [
    ['five-questions-five-plugins', 'features'],
    ['quick-start'],
    ['codex'],
    ['ordo'],
    ['orchestra'],
    ['memento'],
    ['contextus'],
    ['autonomia'],
    ['moving-from-delegator'],
  ]);
});

test('gives every standard page its title', () => {
  const untitled = getStandardPages()
    .filter((page) => !readPage(page).includes(HEADING_1_ID));

  assert.deepEqual(untitled, []);
});

test('gives a rule heading its rule id as its anchor', () => {
  assert.ok(hasId('standards/ENGINEERING.html', 'eng-1'));
});

test('links every internal address to a built file', () => {
  const dead = getPages()
    .flatMap((page) => getLinkedFiles(readPage(page)))
    .filter((path) => !existsSync(join(OUT_DIR, path)));

  assert.deepEqual([...new Set(dead)], []);
});

test('links every site address of the README to a built page', () => {
  const dead = getReadmeLinks()
    .filter(({ file }) => !existsSync(join(OUT_DIR, file)))
    .map(({ address }) => address);

  assert.deepEqual([...new Set(dead)], []);
});

test('links every fragment of a site address of the README to an id on its page', () => {
  const dead = getReadmeLinks()
    .filter(({ file, fragment }) => fragment !== undefined && !hasId(file, fragment))
    .map(({ address }) => address);

  assert.deepEqual([...new Set(dead)], []);
});

test('lists in llms.txt the copy of every built page but the 404 page, once each', () => {
  assert.deepEqual(getLlmsLines().map(({ copy }) => copy).sort(), getPages().map(toCopy).sort());
});

test('writes the copy of every page llms.txt lists', () => {
  const absent = getLlmsLines()
    .map(({ copy }) => copy)
    .filter((copy) => !existsSync(join(OUT_DIR, copy)));

  assert.deepEqual(absent, []);
});

// A page without a description shows the site's, which the home page shows.
test('gives each page in llms.txt the description its page shows as its note', () => {
  const siteDescription = readMetaDescription(HOME_PAGE);
  const differing = getLlmsLines()
    .filter(({ copy, note }) => readMetaDescription(toPage(copy)) !== (note ?? siteDescription))
    .map(({ copy }) => copy);

  assert.deepEqual(differing, []);
});

test('links every page in its head to llms.txt and to its copy, once each', () => {
  const unlinked = getPages().filter((page) => ![
    DESCRIBED_BY,
    `<link rel="alternate" type="text/markdown" href="/${ toCopy(page) }">`,
  ].every((tag) => countTags(readPage(page), tag) === 1));

  assert.deepEqual(unlinked, []);
});

test('links the 404 page in its head to llms.txt, once', () => {
  assert.equal(countTags(readPage(NOT_FOUND_PAGE), DESCRIBED_BY), 1);
});

test('gives llms.txt and the Quick Start copy the install block of the README', () => {
  const install = getReadmeRegion('install');

  assert.equal(FENCED_BLOCK.exec(readPage(QUICK_START_COPY))?.[0], install);
  assert.ok(readPage(LLMS).includes(install), install);
});

test('gives llms.txt the requirements of the README', () => {
  const requirements = getReadmeRegion('requirements');

  assert.ok(readPage(LLMS).includes(requirements), requirements);
});

test(
  'gives llms.txt the README\'s install line for the shell and the session, each under its sentence',
  () => {
    const llms = readPage(LLMS);
    const installed = String(SESSION_INSTALL.exec(getReadmeRegion('install'))?.[1]);

    assert.equal(
      getBlockLineAfter(llms, SHELL_LINE_SENTENCE),
      `claude plugin install ${ installed }`,
    );
    assert.equal(getBlockLineAfter(llms, SESSION_LINE_SENTENCE), `/plugin install ${ installed }`);
  },
);

test('gives the Quick Start copy the requirements of the README', () => {
  const requirements = getReadmeRegion('requirements');

  assert.ok(readPage(QUICK_START_COPY).includes(requirements), requirements);
});

test('fills in llms.txt every placeholder the block for agents holds', () => {
  const block = readFileSync(FOR_AGENTS, 'utf8');
  const llms = readPage(LLMS);

  assert.deepEqual(PLACEHOLDERS.filter((placeholder) => !block.includes(placeholder)), []);
  assert.deepEqual(PLACEHOLDERS.filter((placeholder) => llms.includes(placeholder)), []);
});

test('reads a leading /plugin of the install block as claude plugin for an agent', () => {
  assert.equal(
    toAgentInstall('```text\n/plugin install x --marketplace y\n```'),
    '```text\nclaude plugin install x --marketplace y\n```',
  );
});

test('holds the block for agents to its line limit', () => {
  const lines = readFileSync(FOR_AGENTS, 'utf8').trimEnd().split('\n').length;

  assert.ok(lines <= FOR_AGENTS_MAX_LINES, `${ String(lines) } lines`);
});

test('takes the hero lines and the description from the README', () => {
  const home = readPage(HOME_PAGE);
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const lines = HOME_LINES.map((pattern) => pattern.exec(home)?.[0]);

  assert.deepEqual(lines.filter((line) => line !== undefined && readme.includes(line)), lines);
});

test('shows the logo in the nav, as the favicon and in the README', () => {
  const home = readPage(HOME_PAGE);
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');

  assert.ok(existsSync(join(OUT_DIR, LOGO)));
  assert.deepEqual(LOGO_TAGS.filter((pattern) => !pattern.test(home)), []);
  assert.ok(readme.includes(README_LOGO));
  assert.ok(existsSync(join(ROOT, README_LOGO)));
});

// docs without what a build or a dev server of the checkout left in it, the
// files its pages and its config read outside it, and a link to the packages
// the build resolves from its own directory.
function copySources(): void {
  cpSync(join(ROOT, 'docs'), join(SITE_DIR, 'docs'), {
    recursive: true,
    filter: (path) => !BUILD_LEFTOVERS.includes(basename(path)),
  });
  cpSync(join(ROOT, 'standards'), join(SITE_DIR, 'standards'), { recursive: true });
  cpSync(README, join(SITE_DIR, 'README.md'));
  symlinkSync(dirname(PACKAGE), join(SITE_DIR, 'node_modules'));
}

function getPages(): string[] {
  return [...SECTION_PAGES, ...getStandardPages()];
}

function getStandardPages(): string[] {
  return readdirSync(join(ROOT, 'standards'))
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => `standards/${ name.slice(0, -'.md'.length) }.html`);
}

function getLlmsLines(): LlmsLine[] {
  return [...readPage(LLMS).matchAll(LLMS_LINE)].map(([, copy = '', note]) => ({ copy, note }));
}

// VitePress writes the description it parsed from a page's front matter into
// the meta tag with no escaping.
function readMetaDescription(page: string): string | undefined {
  return META_DESCRIPTION.exec(readPage(page))?.[0];
}

function toPage(copy: string): string {
  return copy.replace(COPY_END, '.html');
}

function toCopy(page: string): string {
  return page.replace(PAGE_EXTENSION, COPY_EXTENSION);
}

// The files the internal links of a page name: an address without its
// fragment, a directory as its index.html.
function getLinkedFiles(html: string): string[] {
  return [...html.matchAll(INTERNAL_ADDRESS)]
    .map((match) => match[0].replace(DIRECTORY_END, `/${ HOME_PAGE }`));
}

// The addresses of the site the README names, each with its built file: the
// home page, a path with an extension as itself, such as `llms.txt`, or the
// page of a path without one.
function getReadmeLinks(): ReadmeLink[] {
  return [...readFileSync(join(ROOT, 'README.md'), 'utf8').matchAll(README_SITE_ADDRESS)]
    .map(([address, path, fragment]) => ({
      address,
      file: path === undefined ? HOME_PAGE : getBuiltFile(path),
      fragment,
    }));
}

// The text between the markers of a README region, trimmed and not empty.
function getReadmeRegion(name: string): string {
  const pattern = new RegExp(
    `^<!-- #region ${ name } -->\\n([\\s\\S]*?)^<!-- #endregion ${ name } -->$`,
    'mu',
  );
  const region = pattern.exec(readFileSync(README, 'utf8'))?.[1]?.trim() ?? '';

  assert.notEqual(region, '', `README.md has no region ${ name }`);

  return region;
}

// The first line of the fenced block right under `sentence` in `text`.
function getBlockLineAfter(text: string, sentence: string): string | undefined {
  const [, rest = ''] = text.split(sentence);

  return BLOCK_LINE.exec(rest)?.[1];
}

function getBuiltFile(path: string): string {
  return extname(path) === '' ? `${ path }.html` : path;
}

function hasId(page: string, id: string): boolean {
  return readPage(page).includes(` id="${ id }"`);
}

function countTags(html: string, tag: string): number {
  return html.split(tag).length - 1;
}

function readPage(path: string): string {
  return readFileSync(join(OUT_DIR, path), 'utf8');
}
