import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { toMarkdown } from './to-markdown.ts';

export interface LlmsLink {
  readonly text: string;
  readonly link: string;
}

// One `##` part of the map: its heading and its links, in order.
export interface LlmsGroup {
  readonly heading: string;
  readonly links: readonly LlmsLink[];
}

// The parts of VitePress's site config the map reads, typed here because
// VitePress's own types do not check under the repository's compiler options.
export interface LlmsSiteConfig {
  readonly srcDir: string;
  readonly outDir: string;
  readonly site: { readonly title: string; readonly description: string };
}

export const LLMS_FILE = 'llms.txt';

const HOME_LINK = '/';
const HOME_PAGE = 'index';
const COPY_EXTENSION = '.md';
// The README's plugin list, included as a page at the site's root includes it.
const README_PLUGINS = '<!--@include: ../README.md#plugins-->';
// The whole README, included the same way, with its region markers dropped.
const README = '<!--@include: ../README.md-->';
// The block for agents, with the placeholders the README fills.
const FOR_AGENTS = new URL('for-agents.md', import.meta.url);
const INSTALL_HEADING = 'Quick Start';
const REQUIREMENTS_HEADING = 'Requirements';
const HEADING_2 = '## ';
const FENCED_BLOCK = /^```.*\n[\s\S]*?^```$/mu;
const PARAGRAPH_END = /\n\s*\n/u;
// A line the person types in a session, which an agent runs as a shell command.
const SESSION_COMMAND = /^\/plugin /gmu;
const SHELL_COMMAND = 'claude plugin ';
const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---/u;
const DESCRIPTION = /^description:\s*(["']?)(.*?)\1\s*$/mu;

// Writes into the build output a Markdown copy of each page of the site the
// map lists, at the page's path with `.md`, and `llms.txt`, the map of the
// site for an agent. `address` is the site's origin, which the map's links
// carry.
export function writeLlms(
  siteConfig: LlmsSiteConfig,
  address: string,
  groups: readonly LlmsGroup[],
): void {
  const { srcDir, outDir, site } = siteConfig;
  const copies = groups
    .flatMap(({ links }) => links.map(({ link }) => getCopy(link)))
    .filter((copy) => copy !== undefined);

  for (const copy of copies) {
    const source = join(srcDir, copy);

    mkdirSync(dirname(join(outDir, copy)), { recursive: true });
    writeFileSync(join(outDir, copy), toMarkdown(readFileSync(source, 'utf8'), source));
  }

  const parts = [
    `# ${ site.title }`,
    `> ${ site.description }`,
    toMarkdown(README_PLUGINS, join(srcDir, LLMS_FILE)).trim(),
    getForAgents(toMarkdown(README, join(srcDir, LLMS_FILE))),
    ...groups.map(({ heading, links }) => [
      `## ${ heading }`,
      '',
      ...links.map((link) => getLine(link, siteConfig, address)),
    ].join('\n')),
  ];

  writeFileSync(join(outDir, LLMS_FILE), `${ parts.join('\n\n') }\n`);
}

// The copy of a page of the site, as a path under the output directory, which
// is also the path of its source under the source directory; undefined for an
// address outside the site.
export function getCopy(link: string): string | undefined {
  if (!link.startsWith(HOME_LINK)) {
    return undefined;
  }

  return `${ link === HOME_LINK ? HOME_PAGE : link.slice(HOME_LINK.length) }${ COPY_EXTENSION }`;
}

// The map's line of one link: a page of the site links to its copy with its
// description as the note, the home page with the site's description.
function getLine({ text, link }: LlmsLink, siteConfig: LlmsSiteConfig, address: string): string {
  const copy = getCopy(link);

  if (copy === undefined) {
    return `- [${ text }](${ link })`;
  }

  const note = link === HOME_LINK
    ? siteConfig.site.description
    : readDescription(readFileSync(join(siteConfig.srcDir, copy), 'utf8'));

  return `- [${ text }](${ address }/${ copy })${ note === undefined ? '' : `: ${ note }` }`;
}

// The block for agents with its placeholders filled from the README:
// `{install}` with the first code block of its Quick Start, `{agent-install}`
// with the same block as shell commands and `{requirements}` with the first
// paragraph of its Requirements. A missing part throws, so the build fails.
function getForAgents(readme: string): string {
  const install = FENCED_BLOCK.exec(getSection(readme, INSTALL_HEADING))?.[0];
  const [requirements] = getSection(readme, REQUIREMENTS_HEADING).trim().split(PARAGRAPH_END);

  if (install === undefined || requirements === undefined || requirements === '') {
    throw new Error('README.md has no install block or no requirements paragraph');
  }

  return readFileSync(FOR_AGENTS, 'utf8').trim()
    .replaceAll('{install}', () => install)
    .replaceAll('{agent-install}', () => toAgentInstall(install))
    .replaceAll('{requirements}', () => requirements);
}

// The install block as an agent runs it: a leading `/plugin`, typed in a
// session, read as the shell's `claude plugin`.
export function toAgentInstall(install: string): string {
  return install.replace(SESSION_COMMAND, SHELL_COMMAND);
}

// The text under a `##` heading of the README, up to the next one.
function getSection(readme: string, heading: string): string {
  const lines = readme.split('\n');
  const start = lines.indexOf(`${ HEADING_2 }${ heading }`);
  const end = lines.findIndex((line, index) => index > start && line.startsWith(HEADING_2));

  if (start === -1) {
    throw new Error(`README.md has no heading ${ HEADING_2 }${ heading }`);
  }

  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n');
}

// The `description` of a page's own front matter, without its quotes.
function readDescription(source: string): string | undefined {
  const frontMatter = FRONT_MATTER.exec(source)?.[1] ?? '';

  return DESCRIPTION.exec(frontMatter)?.[2];
}
