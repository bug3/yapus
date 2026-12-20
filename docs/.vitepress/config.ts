import { readdirSync } from 'node:fs';
import { getHeadLinks } from './llms/get-head-links.ts';
import { writeLlms, type LlmsGroup, type LlmsSiteConfig } from './llms/write-llms.ts';
import { setRuleHeadingIds } from './set-rule-heading-ids.ts';

interface LinkEntry {
  readonly text: string;
  readonly link: string;
}

// A page's front matter: its own head entries and every other key it holds.
interface FrontMatter {
  readonly head?: readonly unknown[];
  readonly [key: string]: unknown;
}

// The parts of VitePress's page data the head links read, typed here because
// VitePress's own types do not check under the repository's compiler options.
interface PageData {
  readonly relativePath: string;
  readonly frontmatter: FrontMatter;
}

const STANDARDS_DIR = new URL('../../standards/', import.meta.url);
const REPOSITORY = 'https://github.com/bug3/yapus';
// The site's origin, which the links of llms.txt carry.
const SITE = 'https://yapus.dev';
// The source path VitePress gives the 404 page it makes.
const NOT_FOUND_PAGE = '404.md';

// The sections with a page each, in nav and sidebar order.
const SECTIONS: readonly LinkEntry[] = [
  { text: 'Quick Start', link: '/quick-start' },
  { text: 'Codex', link: '/codex' },
  { text: 'ordo', link: '/ordo' },
  { text: 'memento', link: '/memento' },
  { text: 'orchestra', link: '/orchestra' },
  { text: 'contextus', link: '/contextus' },
  { text: 'autonomia', link: '/autonomia' },
];

// One sidebar entry per file in standards/, so a new standard needs only its
// include page.
const STANDARDS: readonly LinkEntry[] = readdirSync(STANDARDS_DIR)
  .filter((name) => name.endsWith('.md'))
  .sort()
  .map((name) => name.slice(0, -'.md'.length))
  .map((name) => ({ text: name, link: `/standards/${ name }` }));

// The map of llms.txt: every page the build makes but the 404 page, with a
// Markdown copy each, and the repository.
const LLMS_MAP: readonly LlmsGroup[] = [
  { heading: 'Pages', links: [{ text: 'Home', link: '/' }, ...SECTIONS] },
  { heading: 'Standards', links: STANDARDS },
  {
    heading: 'Optional',
    links: [
      { text: 'Moving from delegator', link: '/from-delegator' },
      { text: 'GitHub repository', link: REPOSITORY },
    ],
  },
];

// VitePress reads the default export; the named one is the module's own name.
export const config = {
  title: 'yapus',
  description: 'Standards and orchestration for coding with an AI agent.',
  // The fragments the Codex page includes, one per plugin, are no pages.
  srcExclude: ['codex/**'],
  head: [['link', { rel: 'icon', type: 'image/svg+xml', href: '/logo.svg' }]],
  markdown: { config: setRuleHeadingIds },
  themeConfig: {
    logo: '/logo.svg',
    nav: [...SECTIONS, { text: 'Standards', link: '/standards/PRINCIPLES' }],
    sidebar: [...SECTIONS, { text: 'Standards', items: STANDARDS }],
    // A section is one `##` heading over `###` subsections.
    outline: [2, 3],
    socialLinks: [{ icon: 'github', link: REPOSITORY }],
    search: { provider: 'local' },
  },
  // The head links go into the page data, whose head the client sets again on
  // each navigation; the returned front matter replaces the page's own.
  transformPageData: ({ relativePath, frontmatter }: PageData): { frontmatter: FrontMatter } => ({
    frontmatter: {
      ...frontmatter,
      head: [...frontmatter.head ?? [], ...getHeadLinks(relativePath, LLMS_MAP)],
    },
  }),
  // The 404 page has no page data to write its head links into.
  transformHead: ({ page }: { readonly page: string }) => (
    page === NOT_FOUND_PAGE ? getHeadLinks(page, LLMS_MAP) : []
  ),
  buildEnd: (siteConfig: LlmsSiteConfig): void => {
    writeLlms(siteConfig, SITE, LLMS_MAP);
  },
} as const;

export default config;
