import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { after, test } from 'node:test';
import { toAgentInstall } from '../../../docs/.vitepress/llms/write-llms.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const VITEPRESS = join(ROOT, 'node_modules', 'vitepress', 'bin', 'vitepress.js');
const BUILD_TIMEOUT_MS = 120000;
const HOME_PAGE = 'index.html';
const LLMS = 'llms.txt';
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
// A region marker line, which neither a page nor llms.txt shows.
const REGION_MARKER = /^<!-- #(?:end)?region [\w-]+ -->\n/gmu;
const FENCED_BLOCK = /^```.*\n[\s\S]*?^```$/mu;
const PARAGRAPH_END = /\n\s*\n/u;
const PLACEHOLDERS: readonly string[] = ['{install}', '{agent-install}', '{requirements}'];
const QUICK_START_COPY = 'quick-start.md';
const FOR_AGENTS = join(ROOT, 'docs', '.vitepress', 'llms', 'for-agents.md');
const FOR_AGENTS_MAX_LINES = 30;

interface LlmsLine {
  readonly copy: string;
  readonly note: string | undefined;
}

interface ReadmeLink {
  readonly address: string;
  readonly file: string;
  readonly fragment: string | undefined;
}

// One build serves every test in the file; its output stays out of the
// repository.
const OUT_DIR = mkdtempSync(join(tmpdir(), 'yapus-site-'));
const build = spawnSync(process.execPath, [VITEPRESS, 'build', 'docs', '--outDir', OUT_DIR], {
  cwd: ROOT,
  encoding: 'utf8',
  timeout: BUILD_TIMEOUT_MS,
});

after(() => {
  rmSync(OUT_DIR, { recursive: true, force: true });
});

test('builds the site with exit code 0', () => {
  assert.equal(build.status, 0, build.stderr);
});

test('builds the section pages and one page per standard', () => {
  const pages = readdirSync(OUT_DIR, { encoding: 'utf8', recursive: true })
    .filter((path) => path.endsWith('.html') && path !== '404.html')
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

test('links every page in its head to llms.txt and to its copy', () => {
  const unlinked = getPages().filter((page) => ![
    `<link rel="describedby" href="/${ LLMS }">`,
    `<link rel="alternate" type="text/markdown" href="/${ toCopy(page) }">`,
  ].every((tag) => readPage(page).includes(tag)));

  assert.deepEqual(unlinked, []);
});

test('gives llms.txt and the Quick Start copy the install block of the README', () => {
  const install = getReadmeInstall();

  assert.equal(FENCED_BLOCK.exec(readPage(QUICK_START_COPY))?.[0], install);
  assert.ok(readPage(LLMS).includes(install), install);
});

test('gives llms.txt the requirements and the install block for an agent from the README', () => {
  const llms = readPage(LLMS);
  const requirements = getReadmeSection('Requirements').trim().split(PARAGRAPH_END)[0] ?? '';
  const agentInstall = toAgentInstall(getReadmeInstall());

  assert.notEqual(requirements, '');
  assert.ok(llms.includes(requirements), requirements);
  assert.ok(llms.includes(agentInstall), agentInstall);
});

test('gives the Quick Start copy the requirements of the README', () => {
  const requirements = getReadmeSection('Requirements').trim().split(PARAGRAPH_END)[0] ?? '';

  assert.notEqual(requirements, '');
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

// The first code block of the README's Quick Start, fences included.
function getReadmeInstall(): string {
  const install = FENCED_BLOCK.exec(getReadmeSection('Quick Start'))?.[0];

  assert.ok(install !== undefined, 'README.md has no code block under ## Quick Start');

  return install;
}

// The text under a `##` heading of the README, up to the next one, without
// region markers.
function getReadmeSection(heading: string): string {
  const readme = readFileSync(README, 'utf8').replace(REGION_MARKER, '');
  const pattern = new RegExp(`^## ${ heading }\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'mu');
  const section = pattern.exec(readme)?.[1];

  assert.ok(section !== undefined, `README.md has no ## ${ heading }`);

  return section;
}

function getBuiltFile(path: string): string {
  return extname(path) === '' ? `${ path }.html` : path;
}

function hasId(page: string, id: string): boolean {
  return readPage(page).includes(` id="${ id }"`);
}

function readPage(path: string): string {
  return readFileSync(join(OUT_DIR, path), 'utf8');
}
