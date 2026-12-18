import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { isSessionOff } from '../../../shared/policy/is-session-off.ts';
import type { MemoryEvent } from '../../../../shared/memory/parse-event.ts';
import { formatRules, type RuleFormat } from '../../../../shared/memory/format-rules.ts';
import {
  type Entry,
  readEntries,
  readRuleEntries,
} from '../../../../shared/memory/read-entries.ts';
import { getRecordConfig } from '../../../shared/decisions/store/get-record-directory.ts';
import { getRecordPath, readHanded, recordHanded } from './record-handed.ts';

const TEXTS_PATH = join(import.meta.dirname, 'handover.md');

// What one output holds at most, under the cap past which Claude Code shows
// the agent a preview of a hook's text.
export const MAX_CHARACTERS = 8000;

// A hooked call, as its gate read it.
export interface Call {
  // The PreToolUse payload.
  readonly stdinText: string;
  // The state directory, which holds the session's mode and its record of the
  // rules it was handed.
  readonly dataDir: string | undefined;
  // CLAUDE_PROJECT_DIR, the root of the project whose memory is read.
  readonly projectDir: string | undefined;
  // The directory whose memory holds the person's rules for every project, as
  // the start list reads it.
  readonly configDirectory: string | undefined;
}

// The directory whose memory holds the person's rules, as the start list
// finds it, or undefined when the active store cannot be found, so that the
// project's rules are still handed.
export function findConfigDirectory(env: NodeJS.ProcessEnv): string | undefined {
  try {
    return getRecordConfig(env);
  } catch {
    return undefined;
  }
}

// The PreToolUse output that hands the main agent the rules of the project's
// memory whose event the call is, in name order, and after them the person's
// rules of the call, by their absolute paths so that a project rule of the
// same name is handed apart, or undefined when nothing is handed: the project
// directory is not set, the session is switched off, or no rule names the
// call. The person's rules are those of the configuration directory's memory
// when that directory is absolute and is not the project's, whose rules are
// already read. A replaced rule is not handed. A
// session gets the body of a rule once: a rule whose body it was handed comes
// as one line, and the record of them is kept in the plugin's data directory;
// with a record that cannot be read or written the body comes again. As many
// of the first other rules as fit come with their bodies and the rest as one
// line each, so the whole stays within MAX_CHARACTERS; when the lines alone
// pass it, nothing is handed. Throws when the project's memory directory or
// the texts file cannot be read.
export function getHandover(
  call: Call,
  isCalled: (event: MemoryEvent) => boolean,
): string | undefined {
  const { stdinText, dataDir, projectDir } = call;

  if (projectDir === undefined || projectDir === '' || isSessionOff(stdinText, dataDir)) {
    return undefined;
  }

  const rules = [
    ...readEntries(projectDir).entries,
    ...readPersonRules(projectDir, call.configDirectory),
  ].filter(({ event, supersededBy }) => (
    event !== undefined && supersededBy === undefined && isCalled(event)
  ));

  if (rules.length === 0) {
    return undefined;
  }

  const recordPath = getRecordPath(stdinText, dataDir);
  const handover = formatRules(rules, readTexts(), readHanded(recordPath));

  if (handover === undefined) {
    return undefined;
  }

  recordHanded(recordPath, handover.wholePaths);

  return JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: handover.text },
  });
}

// The rules of the configuration directory's memory, each under its absolute
// path; none for a configuration directory that is not absolute or is the
// project's, and none when its rules cannot be read, so that the project's
// rules are still handed: the start list names that failure.
function readPersonRules(projectDir: string, configDirectory: string | undefined): Entry[] {
  if (configDirectory === undefined || !isAbsolute(configDirectory)
    || isSameDirectory(projectDir, configDirectory)) {
    return [];
  }

  let rules: readonly Entry[];

  try {
    rules = readRuleEntries(configDirectory).entries;
  } catch {
    return [];
  }

  return rules.map((rule) => ({ ...rule, path: join(configDirectory, rule.path) }));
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

function readTexts(): RuleFormat {
  const [heading = '', pointer = ''] = readFileSync(TEXTS_PATH, 'utf8').split('\n');

  return { heading, pointer, limit: MAX_CHARACTERS };
}
