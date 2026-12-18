import { realpathSync } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { findMemoryDirectory } from '../../../../shared/memory/find-memory-directory.ts';
import {
  DIRECTORIES,
  getMemoryDirectory,
  RULES,
} from '../../../../shared/memory/get-memory-directory.ts';
import {
  type Entries,
  type Entry,
  readEntries,
  readRuleEntries,
} from '../../../../shared/memory/read-entries.ts';
import {
  COUNT_PLACEHOLDER,
  DESCRIPTION_PLACEHOLDER,
  LIMIT_PLACEHOLDER,
  NAME_PLACEHOLDER,
  PATH_PLACEHOLDER,
  readStartTexts,
  START_TEXTS_PATH,
  type StartTexts,
} from './read-start-texts.ts';

// The most characters the memory list adds to a session's start.
export const CAP_CHARACTERS = 3000;

// The most characters a rule's description holds before the start lists
// it in a finding.
export const DESCRIPTION_LIMIT = 150;

// Of the room the fixed lines leave under the cap, the parts the project's
// rules and the person's may fill; the findings take the rest.
const PROJECT_SHARE = 0.5;
const PERSON_SHARE = 0.3;

// The project's rules directory as the list names the project's files, from
// its root.
const PROJECT_RULES = `${ join(getMemoryDirectory('.'), RULES) }/`;

const BLOCK_SEPARATOR = '\n\n';

// The person's rules that are not replaced, with the directory that holds
// them and a line for each file of it that cannot be used, or the one line
// of why the directory cannot be read.
export interface PersonRules {
  readonly directory: string;
  readonly rules: readonly Entry[];
  readonly problems: readonly string[];
}

export interface Listed {
  // The project's memory, or undefined where the project holds none.
  readonly memory: Entries | undefined;
  // Undefined where the person's rules are not read.
  readonly personRules: PersonRules | undefined;
  readonly projectFindings: readonly string[];
  readonly personFindings: readonly string[];
}

type Rules = Pick<Listed, 'memory' | 'personRules'>;

// The groups of rules cut to their shares: the list they leave, given its
// findings, and the findings of their cuts.
interface SharedRules {
  readonly format: (findingLines: readonly string[]) => string;
  readonly cuts: readonly string[];
}

// A rule by its path, from the project root for the project's and absolute
// for the person's, as the findings name files.
interface Described {
  readonly path: string;
  readonly description: string;
}

// The directory the session was opened in and Claude Code's configuration
// directory, as the session gives them.
interface Roots {
  readonly projectRoot: string | undefined;
  readonly configDirectory: string | undefined;
}

// An absolute root only, so a relative one never resolves against the hook's
// working directory.
export function hasMemory(projectRoot: string | undefined): projectRoot is string {
  return projectRoot !== undefined && isAbsolute(projectRoot)
    && findMemoryDirectory(projectRoot) !== undefined;
}

// The configuration directory when it is absolute and is not the project
// root, whose list already holds its rules.
export function getPersonDirectory({ projectRoot, configDirectory }: Roots): string | undefined {
  if (configDirectory === undefined || !isAbsolute(configDirectory)) {
    return undefined;
  }

  return projectRoot !== undefined && isAbsolute(projectRoot)
    && isSameDirectory(projectRoot, configDirectory)
    ? undefined
    : configDirectory;
}

// By the real paths, so a link to the configuration directory is the
// directory itself; by the paths as written where either is not on disk.
function isSameDirectory(first: string, second: string): boolean {
  try {
    return realpathSync(first) === realpathSync(second);
  } catch {
    return resolve(first) === resolve(second);
  }
}

// Every rule of the person's that is not replaced and belongs to no hooked
// call, since orchestra's hand-over gives those at their call, and each
// problem of a file under the rules directory by its absolute path; a
// directory that cannot be read gives no rule and the one line of why.
export function readPersonRules(configDirectory: string): PersonRules {
  const directory = `${ join(getMemoryDirectory(configDirectory), RULES) }/`;
  let read: Entries;

  try {
    read = readRuleEntries(configDirectory);
  } catch (error) {
    return {
      directory,
      rules: [],
      problems: [`${ directory }: cannot be read (${ getFirstLine(error) })`],
    };
  }

  return {
    directory,
    rules: read.entries.filter(({ event, supersededBy }) =>
      event === undefined && supersededBy === undefined),
    problems: read.problems.map(({ path, reason }) =>
      `${ join(configDirectory, path) }: ${ reason }`),
  };
}

// The findings the session's start lists for the rules of the project at
// projectRoot and of the person at personRoot, their configuration
// directory: one for each group of rules its share cuts, and one for the
// rules whose description passes DESCRIPTION_LIMIT. None where the start's
// texts or the project's memory cannot be read, since the start then lists no
// rule. Writes nothing to disk.
export function getListCuts(
  projectRoot: string,
  personRoot: string | undefined,
): readonly string[] {
  const read = readStartTexts(START_TEXTS_PATH);

  if (read.kind === 'failure') {
    return [];
  }

  const personDirectory = getPersonDirectory({ projectRoot, configDirectory: personRoot });
  const personRules = personDirectory === undefined
    ? undefined
    : readPersonRules(personDirectory);
  let memory: Entries | undefined;

  try {
    memory = hasMemory(projectRoot) ? readEntries(projectRoot) : undefined;
  } catch {
    return [];
  }

  return shareRules(read.texts, { memory, personRules }).cuts;
}

// The list with the project's rules, then the person's, each within its
// share of the room the fixed lines leave under the cap, and then as many of
// its findings as the cap holds, those of the cuts first and the project's
// before the person's; each group ends in the count of its lines left out.
// The directories, the upkeep rules and the tidy line after the findings are
// the project's: the first two are left out with its memory, the tidy line
// where the project has no finding, since it speaks of work items and
// MEMORY.md alone. Undefined when the fixed lines alone pass the cap.
export function formatList(texts: StartTexts, listed: Listed): string | undefined {
  const rules = shareRules(texts, listed);
  const findings = [...rules.cuts, ...listed.projectFindings, ...listed.personFindings];
  const tidy = listed.projectFindings.length === 0 ? [] : [texts.tidy];
  const format = (keptCount: number): string =>
    rules.format([...cutLines(findings, keptCount, texts.more), ...tidy]);
  const keptCounts = [...findings.keys(), findings.length].map((index) => findings.length - index);
  const keptCount = keptCounts.find((count) => format(count).length <= CAP_CHARACTERS);

  return keptCount === undefined ? undefined : format(keptCount);
}

// The two groups of rules cut to their shares: the project's takes its share
// of the room the fixed lines leave, the person's its own share and what the
// project's leaves unused, and the findings what both leave.
function shareRules(texts: StartTexts, { memory, personRules }: Rules): SharedRules {
  const entries = memory?.entries ?? [];
  const projectRules = entries.filter(({ directory, event, supersededBy }) =>
    directory === RULES && event === undefined && supersededBy === undefined);
  const personRuleEntries = personRules?.rules ?? [];
  const signposts = formatRules(texts.signpost, projectRules);
  const personLines = formatRules(texts.personRule, personRuleEntries);
  const personDirectory = personRules?.directory ?? '';
  const personHeader = texts.personRulesHeader.replace(PATH_PLACEHOLDER, () => personDirectory);
  const format = (
    shownSignposts: readonly string[],
    shownPersonLines: readonly string[],
    findingLines: readonly string[],
  ): string => [
    memory === undefined ? [] : [formatDirectories(texts.directories, entries)],
    signposts.length === 0 ? [] : [texts.signpostsHeader, ...shownSignposts],
    personLines.length === 0 ? [] : [personHeader, ...shownPersonLines],
    memory === undefined ? [] : [texts.upkeep],
    findingLines,
  ]
    .filter((lines) => lines.length > 0)
    .map((lines) => lines.join('\n'))
    .join(BLOCK_SEPARATOR);
  const room = CAP_CHARACTERS - format([], [], []).length;
  const projectShare = Math.floor(room * PROJECT_SHARE);
  const projectKept = getKeptCount(signposts, projectShare, texts.more);
  const shownSignposts = cutLines(signposts, projectKept, texts.more);
  const personShare = Math.floor(room * PERSON_SHARE) + projectShare
    - measureLines(shownSignposts);
  const personKept = getKeptCount(personLines, personShare, texts.more);
  const shownPersonLines = cutLines(personLines, personKept, texts.more);
  const described = [
    ...projectRules.map(({ path, description }) => ({ path, description })),
    ...personRuleEntries.map(({ path, description }) =>
      ({ path: join(personDirectory, basename(path)), description })),
  ];

  return {
    format: (findingLines) => format(shownSignposts, shownPersonLines, findingLines),
    cuts: [
      ...formatCut(texts.cutGroup, PROJECT_RULES, signposts.length - projectKept),
      ...formatCut(texts.cutGroup, personDirectory, personLines.length - personKept),
      ...formatLongDescriptions(texts.longDescriptions, described),
    ],
  };
}

// The most lines of a group that fill no more than its share with the line
// of the count left out, or none where that line alone passes it.
function getKeptCount(lines: readonly string[], share: number, more: string): number {
  const keptCounts = [...lines.keys(), lines.length].map((index) => lines.length - index);

  return keptCounts.find((count) => measureLines(cutLines(lines, count, more)) <= share) ?? 0;
}

// A line under a group's header costs its characters and the line break
// before it.
function measureLines(lines: readonly string[]): number {
  return lines.reduce((sum, line) => sum + line.length + 1, 0);
}

// The finding of a group with cutCount rules left out, none when it lost
// none. The directory is filled last: it is free text.
function formatCut(cutGroup: string, directory: string, cutCount: number): string[] {
  return cutCount === 0
    ? []
    : [
      cutGroup
        .replace(COUNT_PLACEHOLDER, () => String(cutCount))
        .replaceAll(PATH_PLACEHOLDER, () => directory),
    ];
}

// The one finding of every rule whose description passes the limit, with
// their count and the path of the longest, the first of equals; none when no
// description passes it.
function formatLongDescriptions(
  longDescriptions: string,
  described: readonly Described[],
): string[] {
  const long = described.filter(({ description }) => description.length > DESCRIPTION_LIMIT);
  const longest = long.reduce<Described | undefined>(
    (kept, rule) =>
      kept === undefined || rule.description.length > kept.description.length ? rule : kept,
    undefined,
  );

  return longest === undefined
    ? []
    : [
      longDescriptions
        .replace(COUNT_PLACEHOLDER, () => String(long.length))
        .replace(LIMIT_PLACEHOLDER, () => String(DESCRIPTION_LIMIT))
        .replace(PATH_PLACEHOLDER, () => longest.path),
    ];
}

// One line per rule, by its name and description. The description is filled
// last: it is free text and may hold the form of a placeholder.
function formatRules(line: string, rules: readonly Entry[]): string[] {
  return rules.map(({ name, description }) =>
    line
      .replace(NAME_PLACEHOLDER, () => name)
      .replace(DESCRIPTION_PLACEHOLDER, () => description));
}

// The directories line with the count of each directory's entries after its
// name.
function formatDirectories(directories: string, entries: readonly Entry[]): string {
  return DIRECTORIES.reduce((line, directory) => {
    const count = entries.filter((entry) => entry.directory === directory).length;

    return line.replace(
      `${ directory } ${ COUNT_PLACEHOLDER }`,
      () => `${ directory } ${ String(count) }`,
    );
  }, directories);
}

// The first keptCount lines, none for a count under zero, and after them the
// count of the lines left out when there is one.
function cutLines(lines: readonly string[], keptCount: number, more: string): string[] {
  const kept = lines.slice(0, Math.max(keptCount, 0));
  const leftOut = lines.length - kept.length;

  return leftOut === 0
    ? kept
    : [...kept, more.replace(COUNT_PLACEHOLDER, () => String(leftOut))];
}
