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
// Where its value ends: at the next key or at the line that closes the head.
const NEXT_KEY = /\n(?=---|[\w-]+:)/u;
const COMMENT = /(?:^|\s)#.*$/gmu;
const ENTRY_MARK = /^[ \t]*-\s+/gmu;
const FLOW_LIST = /^\s*\[([\s\S]*)\]\s*$/u;
const QUOTES = /^["']|["']$/gu;
// A glob of the value; a comma in braces, also in braces inside others, parts
// none.
const PATTERN = /(?:\{(?:[^{}]|\{[^{}]*\})*\}|[^,\n{}])+/gu;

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
  const [value = ''] = below.split(NEXT_KEY, 1);
  const globs = value.replaceAll(COMMENT, '').replaceAll(ENTRY_MARK, '')
    .replace(FLOW_LIST, '$1').match(PATTERN) ?? [];

  return globs.map((glob) => glob.trim().replaceAll(QUOTES, ''))
    .filter((glob) => glob !== '')
    .flatMap(expandBraces);
}
