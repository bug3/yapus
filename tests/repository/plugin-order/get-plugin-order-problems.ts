import { join } from 'node:path';
import { readUtf8 } from '../../helpers/read-utf8.ts';

const PLUGINS: readonly string[] = ['ordo', 'memento', 'orchestra', 'contextus', 'autonomia'];
const ORDER = PLUGINS.join(', ');
const PLUGIN_WORD = new RegExp(String.raw`\b(?:${ PLUGINS.join('|') })\b`, 'g');
const NONE = 'none';

interface PluginList {
  readonly path: string;
  // The lines of the file that together hold the list.
  readonly lines: RegExp;
}

const LISTS: readonly PluginList[] = [
  { path: '.claude-plugin/marketplace.json', lines: /^ {6}"name": "/ },
  { path: 'plugins/yapus/.claude-plugin/plugin.json', lines: /^ {4}"[a-z]+",?$/ },
  { path: 'plugins/yapus/.claude-plugin/plugin.json', lines: /^ {2}"description": / },
  { path: 'README.md', lines: /^\| \*\*[a-z]+\*\* \|/ },
  { path: 'docs/.vitepress/config.ts', lines: /^ {2}\{ text: '[a-z]+', link: '\/[a-z]+' \},$/ },
  { path: 'docs/index.md', lines: /\(\*\*[a-z]+\*\*\)/ },
];

// Every list of the plugins under root that does not name them in the one
// order, as "<file>:<line> names the plugins as <order found>; write them as
// <order>", the line being the list's first; a list whose lines are gone
// names them as none at line 1. A file that cannot be read throws.
export function getPluginOrderProblems(root: string): string[] {
  const texts = new Map(LISTS.map(({ path }) => [path, readUtf8(join(root, path)) ?? '']));

  return LISTS.flatMap(({ path, lines }) => {
    const listLines = (texts.get(path) ?? '')
      .split('\n')
      .map((text, index) => ({ text, number: index + 1 }))
      .filter(({ text }) => lines.test(text));
    const names = [...new Set(listLines.flatMap(({ text }) => text.match(PLUGIN_WORD) ?? []))];
    const found = names.length === 0 ? NONE : names.join(', ');
    const line = listLines[0]?.number ?? 1;

    return found === ORDER
      ? []
      : [`${ path }:${ String(line) } names the plugins as ${ found }; write them as ${ ORDER }`];
  });
}
