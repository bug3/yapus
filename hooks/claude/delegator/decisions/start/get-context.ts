import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { formatCode } from '../../afk/report/format-code.ts';
import { getMemoryDirectory } from '../../memory/get-memory-directory.ts';
import { parseStart } from '../../recall/parse-start.ts';
import { NO_CONFIG_DIRECTORY } from '../store/get-record-directory.ts';

export interface Input {
  readonly stdinText: string;
  // Whether the person switched the session off.
  readonly isOff: boolean;
  // CLAUDE_PLUGIN_DATA, which Claude Code sets for a plugin's hooks.
  readonly dataDir: string | undefined;
  // CLAUDE_PROJECT_DIR, the directory the session was opened in.
  readonly projectRoot: string | undefined;
  // Claude Code's configuration directory, which holds the person's rules.
  readonly configDirectory: string | undefined;
  // The person's record of decisions, which the command writes.
  readonly recordDirectory: string | undefined;
}

export type Context =
  | { readonly kind: 'output'; readonly json: string }
  | { readonly kind: 'silence' }
  | { readonly kind: 'failure'; readonly detail: string };

// The start text with its placeholders, beside this module.
export const START_TEXT_PATH = join(import.meta.dirname, 'start.md');

// The most characters the start text adds to a session's start.
export const MAX_CHARACTERS = 1500;

export const NOT_GIVEN = 'the decision record\'s start text is not given';

// The runner the plugin's hook commands call, beside the hook tree.
const RUN_SH = join(import.meta.dirname, '..', '..', '..', '..', 'run.sh');
const RECORD = 'claude/delegator/decisions/record';
const RULES = 'rules';
// The project's rules directory as the text names it, under the project root.
const PROJECT_RULES = '.yapus/memory/rules/';
const PLACEHOLDER = /\{[a-z-]+\}/gu;
// The line terminators formatCode turns into a space.
const LINE_BREAK = /[\n\v\f\r\u0085\u2028\u2029]/u;
// A word the shell reads as itself, with no quoting.
const PLAIN_WORD = /^[\w./-]+$/u;

// The SessionStart output that names the person's command of the decision
// record with this session's directories and id, the marker of a recommended
// option, the answers to an /afk report and the rules directories a proposed
// rule may go to, or why it cannot. A session switched off is silence, since
// its prompts are not logged and the command cannot check a quote. Reads the
// start text and whether the project has a rules directory; writes nothing.
export function getContext(input: Input): Context {
  if (input.isOff) {
    return { kind: 'silence' };
  }

  const parsed = parseStart(input.stdinText);

  if (parsed.kind === 'failure') {
    return makeFailure(parsed.reason);
  }

  const found = findDirectories(input);

  if (found.kind === 'failure') {
    return makeFailure(found.detail);
  }

  const template = readTemplate(START_TEXT_PATH);

  if (template.kind === 'failure') {
    return makeFailure(template.detail);
  }

  const { dataDir, projectRoot, configDirectory, recordDirectory } = found.directories;
  const personRules = `${ join(getMemoryDirectory(configDirectory), RULES) }/`;
  const command = [
    'bash', RUN_SH, RECORD, recordDirectory, dataDir, parsed.start.sessionId, projectRoot,
  ].map(quoteWord).join(' ');
  const values: ReadonlyMap<string, string> = new Map([
    ['{command}', formatCode(command)],
    ['{rules}', describeRules(projectRoot, personRules)],
  ]);
  // One pass, so a path that holds a placeholder's name is left as it is.
  const additionalContext = template.text
    .replace(PLACEHOLDER, (placeholder) => values.get(placeholder) ?? placeholder);

  if (additionalContext.length > MAX_CHARACTERS) {
    const count = `${ String(additionalContext.length) } characters, over ${
      String(MAX_CHARACTERS) }`;

    return makeFailure(`the start text has ${ count }; shorten ${ START_TEXT_PATH }`);
  }

  const hookSpecificOutput = { hookEventName: 'SessionStart', additionalContext };

  return { kind: 'output', json: JSON.stringify({ hookSpecificOutput }) };
}

interface Directories {
  readonly dataDir: string;
  readonly projectRoot: string;
  readonly configDirectory: string;
  readonly recordDirectory: string;
}

type FoundDirectories =
  | { readonly kind: 'directories'; readonly directories: Directories }
  | { readonly kind: 'failure'; readonly detail: string };

// The directories the command and the text name, or which one is missing or
// cannot be printed. A relative project root would resolve against the
// command's working directory, and a code span turns a line break into a
// space, which would print another path.
function findDirectories(input: Input): FoundDirectories {
  const { dataDir, projectRoot, configDirectory, recordDirectory } = input;

  if (dataDir === undefined || dataDir === '') {
    return { kind: 'failure', detail: 'CLAUDE_PLUGIN_DATA is not set' };
  }

  if (projectRoot === undefined || !isAbsolute(projectRoot)) {
    return { kind: 'failure', detail: 'CLAUDE_PROJECT_DIR is not an absolute path' };
  }

  if (configDirectory === undefined || recordDirectory === undefined) {
    return { kind: 'failure', detail: NO_CONFIG_DIRECTORY };
  }

  const broken = [
    { name: 'the plugin directory', directory: RUN_SH },
    { name: 'CLAUDE_PLUGIN_DATA', directory: dataDir },
    { name: 'CLAUDE_PROJECT_DIR', directory: projectRoot },
    { name: 'the configuration directory', directory: configDirectory },
  ].find(({ directory }) => LINE_BREAK.test(directory));

  if (broken !== undefined) {
    return { kind: 'failure', detail: `${ broken.name } holds a line break` };
  }

  return {
    kind: 'directories',
    directories: { dataDir, projectRoot, configDirectory, recordDirectory },
  };
}

type Template =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

function readTemplate(path: string): Template {
  try {
    return { kind: 'text', text: readFileSync(path, 'utf8').trimEnd() };
  } catch (error) {
    return { kind: 'failure', detail: `cannot read ${ path }: ${ getFirstLine(error) }` };
  }
}

// A rule for this project goes only where the project keeps its rules.
function describeRules(projectRoot: string, personRules: string): string {
  return hasProjectRules(projectRoot)
    ? describeBothRules(formatCode(personRules))
    : describePersonRules(formatCode(personRules));
}

function describeBothRules(personRules: string): string {
  return `${ formatCode(PROJECT_RULES) } for this project or ${ personRules } for all; the `
    + 'person may change it.';
}

function describePersonRules(personRules: string): string {
  return `${ personRules } for all projects, since this project has no `
    + `${ formatCode(PROJECT_RULES) }.`;
}

// Asked of existsSync first, which answers false where a stat throws: a path
// that runs through a file.
function hasProjectRules(projectRoot: string): boolean {
  const rulesDirectory = join(getMemoryDirectory(projectRoot), RULES);

  return existsSync(rulesDirectory) && statSync(rulesDirectory).isDirectory();
}

// The twin of quoteWord in afk/command/format-run-text.ts.
function quoteWord(word: string): string {
  return PLAIN_WORD.test(word) ? word : `'${ word.replaceAll("'", "'\\''") }'`;
}

function makeFailure(detail: string): Context {
  return { kind: 'failure', detail: `${ detail }; ${ NOT_GIVEN }` };
}
