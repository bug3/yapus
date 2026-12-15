import { getCopy, LLMS_FILE, type LlmsGroup } from './write-llms.ts';

// A head tag as VitePress takes it: its name and its attributes.
type HeadLink = readonly ['link', Readonly<Record<string, string>>];

// The head links of a page, `page` being its source path, such as
// `standards/GIT.md`: every page points to `llms.txt`, and a page the map lists
// to its own Markdown copy. Both are root-relative, so the site test finds
// them among the internal addresses it checks.
export function getHeadLinks(page: string, groups: readonly LlmsGroup[]): HeadLink[] {
  const describedBy: HeadLink = ['link', { rel: 'describedby', href: `/${ LLMS_FILE }` }];
  const isListed = groups.some(({ links }) => links.some(({ link }) => getCopy(link) === page));

  return isListed
    ? [describedBy, ['link', { rel: 'alternate', type: 'text/markdown', href: `/${ page }` }]]
    : [describedBy];
}
