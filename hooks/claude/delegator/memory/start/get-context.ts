import { realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { findMemoryDirectory } from '../find-memory-directory.ts';
import { DIRECTORIES, getMemoryDirectory } from '../get-memory-directory.ts';
import { type Entries, type Entry, readEntries } from '../read-entries.ts';
import { getFindings } from './get-findings.ts';
import {
  COUNT_PLACEHOLDER,
  DESCRIPTION_PLACEHOLDER,
  NAME_PLACEHOLDER,
  PATH_PLACEHOLDER,
  readStartTexts,
  START_TEXTS_PATH,
  type StartTexts,
} from './read-start-texts.ts';

export interface Input {
  readonly stdinText: string;
  // Whether the person switched the session off.
  readonly isOff: boolean;
  // CLAUDE_PROJECT_DIR, the directory the session was opened in.
  readonly projectRoot: string | undefined;
  // Claude Code's configuration directory, whose memory holds the person's
  // rules for every project.
  readonly configDirectory: string | undefined;
  readonly now: Date;
}

export type Context =
  | { readonly kind: 'output'; readonly json: string }
  | { readonly kind: 'silence' }
  | { readonly kind: 'failure'; readonly detail: string };

// The most characters the memory list adds to a session's start.
export const CAP_CHARACTERS = 3000;

export const NOT_GIVEN = 'the memory list is not given';

const BLOCK_SEPARATOR = '\n\n';

const RULES = 'rules';

type ReadMemory =
  | { readonly kind: 'memory'; readonly memory: Entries }
  | { readonly kind: 'failure'; readonly detail: string };

// The person's rules that are not replaced, with the directory that holds
// them and a line for each file of it that cannot be used.
interface PersonRules {
  readonly directory: string;
  readonly rules: readonly Entry[];
  readonly problems: readonly string[];
}

type ReadPersonRules =
  | { readonly kind: 'rules'; readonly personRules: PersonRules }
  | { readonly kind: 'failure'; readonly detail: string };

interface Listed {
  // The project's memory, or undefined where the project holds none.
  readonly memory: Entries | undefined;
  // Undefined where the person's rules are not read.
  readonly personRules: PersonRules | undefined;
  readonly findings: readonly string[];
}

// The SessionStart output that lists the project's memory: its directories
// with their counts, the rules that belong to no hooked call and are not
// replaced, the person's rules for every project, the upkeep rules and what
// needs tidying, or why it cannot. The person's rules are those of the
// configuration directory's memory, listed also in a project with no memory
// directory and left to the project's list when the project is the
// configuration directory itself; a file of the person's rules that cannot be
// used is a finding, by its absolute path. A session switched off, and a
// project with no memory directory where the person has no rule and no such
// file, are silence. Writes nothing to disk.
export function getContext(input: Input): Context {
  if (input.isOff) {
    return { kind: 'silence' };
  }

  const projectRoot = hasMemory(input.projectRoot) ? input.projectRoot : undefined;
  const readProject = projectRoot === undefined ? undefined : readMemory(projectRoot);

  if (readProject?.kind === 'failure') {
    return makeFailure(readProject.detail);
  }

  const configDirectory = getPersonDirectory(input);
  const readPerson = configDirectory === undefined ? undefined : readPersonRules(configDirectory);

  if (readPerson?.kind === 'failure') {
    return makeFailure(readPerson.detail);
  }

  const memory = readProject?.memory;
  const personRules = readPerson?.personRules;
  const personFindings = personRules?.problems ?? [];

  if (memory === undefined && (personRules?.rules ?? []).length === 0
    && personFindings.length === 0) {
    return { kind: 'silence' };
  }

  const read = readStartTexts(START_TEXTS_PATH);

  if (read.kind === 'failure') {
    return makeFailure(read.detail);
  }

  const transcriptPath = getTranscriptPath(input.stdinText);
  const projectFindings = memory === undefined
    ? []
    : getFindings(read.texts, { memory, transcriptPath, now: input.now });
  const findings = [...projectFindings, ...personFindings];
  const additionalContext = formatList(read.texts, { memory, personRules, findings });

  if (additionalContext === undefined) {
    return makeFailure(
      `the fixed lines of the memory list pass ${ String(CAP_CHARACTERS) } characters`,
    );
  }

  const hookSpecificOutput = { hookEventName: 'SessionStart', additionalContext };

  return { kind: 'output', json: JSON.stringify({ hookSpecificOutput }) };
}

// An absolute root only, so a relative one never resolves against the hook's
// working directory.
function hasMemory(projectRoot: string | undefined): projectRoot is string {
  return projectRoot !== undefined && isAbsolute(projectRoot)
    && findMemoryDirectory(projectRoot) !== undefined;
}

// The configuration directory when it is absolute and is not the project
// root, whose list already holds its rules.
function getPersonDirectory({ projectRoot, configDirectory }: Input): string | undefined {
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

// Every rule of the person's that is not replaced, also one that belongs to
// a hooked call, since no hook hands the person's rules over at a call, and
// each problem of a file under the rules directory, as the project's problems
// are worded.
function readPersonRules(configDirectory: string): ReadPersonRules {
  const read = readMemory(configDirectory);

  if (read.kind === 'failure') {
    return read;
  }

  const rulesDirectory = join(getMemoryDirectory(configDirectory), RULES);
  const rulesPrefix = `${ relative(configDirectory, rulesDirectory) }${ sep }`;
  const rules = read.memory.entries.filter(({ directory, supersededBy }) =>
    directory === RULES && supersededBy === undefined);
  const problems = read.memory.problems
    .filter(({ path }) => path.startsWith(rulesPrefix))
    .map(({ path, reason }) => `${ join(configDirectory, path) }: ${ reason }`);

  return {
    kind: 'rules',
    personRules: { directory: `${ rulesDirectory }/`, rules, problems },
  };
}

// The memory under root, a project root or the configuration directory.
function readMemory(root: string): ReadMemory {
  try {
    return { kind: 'memory', memory: readEntries(root) };
  } catch (error) {
    const unread = `cannot read ${ getMemoryDirectory(root) }`;

    return { kind: 'failure', detail: `${ unread }: ${ getFirstLine(error) }` };
  }
}

// The transcript the SessionStart payload names by an absolute path;
// undefined for any other payload, which costs the list its index lines
// alone.
function getTranscriptPath(stdinText: string): string | undefined {
  let payload: unknown;

  try {
    payload = JSON.parse(stdinText);
  } catch {
    return undefined;
  }

  if (!isRecord(payload)) {
    return undefined;
  }

  const { transcript_path: transcriptPath } = payload;

  return typeof transcriptPath === 'string' && isAbsolute(transcriptPath)
    ? transcriptPath
    : undefined;
}

// The list with as many of the project's rules, then of the person's, then
// of its findings, as the cap holds; each group ends in the count of its
// lines left out. The directories and the upkeep rules are the project's and
// are left out with its memory. Undefined when the fixed lines alone pass the
// cap.
function formatList(
  texts: StartTexts,
  { memory, personRules, findings }: Listed,
): string | undefined {
  const entries = memory?.entries ?? [];
  const directories = formatDirectories(texts.directories, entries);
  const signposts = formatRules(
    texts.signpost,
    entries.filter(({ directory, event, supersededBy }) =>
      directory === RULES && event === undefined && supersededBy === undefined),
  );
  const personLines = formatRules(texts.personRule, personRules?.rules ?? []);
  const personHeader = texts.personRulesHeader
    .replace(PATH_PLACEHOLDER, () => personRules?.directory ?? '');
  const format = (keptCount: number): string => {
    const personKept = keptCount - signposts.length;
    const blocks = [
      memory === undefined ? [] : [directories],
      signposts.length === 0
        ? []
        : [texts.signpostsHeader, ...cutLines(signposts, keptCount, texts.more)],
      personLines.length === 0
        ? []
        : [personHeader, ...cutLines(personLines, personKept, texts.more)],
      memory === undefined ? [] : [texts.upkeep],
      findings.length === 0
        ? []
        : [
          ...cutLines(findings, personKept - personLines.length, texts.more),
          texts.tidy,
        ],
    ];

    return blocks
      .filter((lines) => lines.length > 0)
      .map((lines) => lines.join('\n'))
      .join(BLOCK_SEPARATOR);
  };
  const listed = [...signposts, ...personLines, ...findings];
  const keptCounts = [...listed.keys(), listed.length].map((index) => listed.length - index);
  const keptCount = keptCounts.find((count) => format(count).length <= CAP_CHARACTERS);

  return keptCount === undefined ? undefined : format(keptCount);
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

function makeFailure(detail: string): Context {
  return { kind: 'failure', detail: `${ detail }; ${ NOT_GIVEN }` };
}
