import { isAbsolute } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { getMemoryDirectory } from '../../../../shared/memory/get-memory-directory.ts';
import { type Entries, readEntries } from '../../../../shared/memory/read-entries.ts';
import { getFindings } from './get-findings.ts';
import {
  CAP_CHARACTERS,
  formatList,
  getPersonDirectory,
  hasMemory,
  readPersonRules,
} from './get-list-cuts.ts';
import { readStartTexts, START_TEXTS_PATH } from './read-start-texts.ts';

export { CAP_CHARACTERS } from './get-list-cuts.ts';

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

export const NOT_GIVEN = 'the memory list is not given';

type ReadMemory =
  | { readonly kind: 'memory'; readonly memory: Entries }
  | { readonly kind: 'failure'; readonly detail: string };

// The SessionStart output that lists the project's memory: its directories
// with their counts, the rules that belong to no hooked call and are not
// replaced, the person's rules for every project that belong to no hooked
// call, the upkeep rules and what needs tidying, or why it cannot. The
// person's rules are those of the configuration directory's memory, listed
// also in a project with no memory directory and left to the project's list
// when the project is the configuration directory itself; a file of the
// person's rules that cannot be used is a finding, by its absolute path, and
// so is a rules directory that cannot be read, so the project's list is still
// given. Nothing of the person's memory outside its rules is read. A session
// switched off, and a project with no memory directory where the person has
// no rule to list and no such finding, are silence. Writes nothing to disk.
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
  const personRules = configDirectory === undefined
    ? undefined
    : readPersonRules(configDirectory);
  const memory = readProject?.memory;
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
  const additionalContext = formatList(read.texts, {
    memory,
    personRules,
    projectFindings,
    personFindings,
  });

  if (additionalContext === undefined) {
    return makeFailure(
      `the fixed lines of the memory list pass ${ String(CAP_CHARACTERS) } characters`,
    );
  }

  const hookSpecificOutput = { hookEventName: 'SessionStart', additionalContext };

  return { kind: 'output', json: JSON.stringify({ hookSpecificOutput }) };
}

// The memory under the project root.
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

function makeFailure(detail: string): Context {
  return { kind: 'failure', detail: `${ detail }; ${ NOT_GIVEN }` };
}
