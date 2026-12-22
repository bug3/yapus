import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readRecord } from '../../../../../shared/files/read-record.ts';
import { isFile } from '../../../../../shared/memory/is-file.ts';
import { readFrontmatter } from '../../../../../shared/memory/read-frontmatter.ts';
import { matchesPattern } from '../../../../../shared/ordo/matches-pattern.ts';
import { expandBraces } from './expand-braces.ts';

export interface Rule {
  readonly fileName: string;
  // The globs of its paths:, their braces expanded; none for a rule Claude Code
  // always loads.
  readonly patterns: readonly string[];
  readonly body: string;
}

export interface RuleHomes {
  // Claude Code's configuration directory.
  readonly configDir: string | undefined;
  // The root of the session's project.
  readonly projectDir: string;
}

const RULES = 'rules';
const PROJECT_FOLDER = '.claude';
const ENDING = '.md';
const EXCLUDES_KEY = 'claudeMdExcludes';
const SETTINGS = 'settings.json';
const LOCAL_SETTINGS = 'settings.local.json';
const PATHS_KEY = /^paths:/mu;
// A line of the list under the key: an entry, a comment or an empty one.
const LISTED = /^\s*(?:-\s|#|$)/u;
const COMMENT = /(?:^|\s)#.*$/u;
const ENTRY_MARK = /^\s*-\s+/u;
const FLOW_LIST = /^\s*\[(.*)\]\s*$/u;
const QUOTE = /["']/gu;
// A glob of a line; a comma in braces, also in braces inside others, parts none.
const PATTERN = /(?:\{(?:[^{}]|\{[^{}]*\})*\}|[^,{}])+/gu;

// The rules of the person and then of the project, by path, links to files
// followed, without those the claudeMdExcludes of the person's or the project's
// settings leave out. Throws when a folder, a rule or a settings file that is
// there cannot be read.
export function readRules({ configDir, projectDir }: RuleHomes): Rule[] {
  const projectFolder = join(projectDir, PROJECT_FOLDER);
  const settings = [
    ...(configDir === undefined ? [] : [join(configDir, SETTINGS)]),
    join(projectFolder, SETTINGS),
    join(projectFolder, LOCAL_SETTINGS),
  ];
  const excludes = settings.flatMap(readExcludes);

  return [configDir, projectFolder]
    .flatMap((folder) => (folder === undefined ? [] : listRules(join(folder, RULES))))
    .filter((path) => !excludes.some((pattern) => matchesPattern(path, pattern)))
    .map(readRule);
}

function readExcludes(settingsPath: string): string[] {
  const excludes = existsSync(settingsPath) ? readRecord(settingsPath)[EXCLUDES_KEY] : undefined;

  return Array.isArray(excludes)
    ? excludes.filter((pattern) => typeof pattern === 'string')
    : [];
}

function listRules(folder: string): string[] {
  if (!existsSync(folder)) {
    return [];
  }

  return readdirSync(folder, { encoding: 'utf8', recursive: true })
    .filter((name) => name.endsWith(ENDING))
    .sort()
    .map((name) => join(folder, name))
    .filter((path) => isFile(path));
}

function readRule(path: string): Rule {
  const text = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  const { body } = readFrontmatter(text);
  const patterns = readPatterns(text.slice(0, text.length - body.length));

  return { fileName: basename(path), patterns, body: body.trim() };
}

// The globs of paths:, on the line of the key or in the list below it, each once
// for every choice of its braces.
function readPatterns(head: string): string[] {
  const [, below = ''] = head.split(PATHS_KEY);
  const [inline = '', ...lines] = below.split('\n');
  const end = lines.findIndex((line) => !LISTED.test(line));

  return [inline, ...lines.slice(0, end === -1 ? undefined : end)]
    .map((line) => line.replace(COMMENT, '').replace(ENTRY_MARK, '').replace(FLOW_LIST, '$1'))
    .flatMap((line) => line.replaceAll(QUOTE, '').match(PATTERN) ?? [])
    .map((pattern) => pattern.trim())
    .filter((pattern) => pattern !== '')
    .flatMap(expandBraces);
}
