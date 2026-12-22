import { readdirSync, readFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { getExclusion } from '../../../shared/exclusion/get-exclusion.ts';
import { formatMessage } from '../../../shared/format-message.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { getProjectSettingsPath } from '../../../shared/hooks-path/get-project-directory.ts';
import { getRulesDirectory } from '../../../shared/hooks-path/get-rules-directory.ts';
import { getStampPath } from '../../../shared/hooks-path/get-stamp-path.ts';
import { readGlobalHooksPath } from '../../../shared/hooks-path/read-global-hooks-path.ts';
import { getOrdoConfigDirectory } from '../../../shared/ordo/get-ordo-config-directory.ts';
import { readPlugin } from '../../../shared/ordo/read-plugin.ts';
import { getLine, type ProjectSettings } from './get-line.ts';

const PROGRAM = 'ordo check';
const MISSING = 'ENOENT';
const RULE_EXTENSION = '.md';

// A state to report is a line on stdout and exit 0; a crash is a line on stderr
// and exit 2, which at SessionStart shows the person the error and blocks nothing.
function main(): void {
  try {
    const root = process.argv[2] ?? '';
    const home = process.env.HOME ?? '';
    const projectDir = process.env.CLAUDE_PROJECT_DIR ?? '';
    const exclusion = getExclusion(projectDir, home, process.env);
    const config = getOrdoConfigDirectory(process.env, 'yapus ordo');
    // The active profile's folder; HOME is set wherever a session starts.
    const rulesDirectory = getRulesDirectory(config.kind === 'found' ? config.path : '');
    const line = getLine({
      exclusion,
      settings: exclusion.kind === 'excluded'
        ? readSettings(join(exclusion.root, getProjectSettingsPath()))
        : undefined,
      plugin: readPlugin(root),
      stamp: readStamp(home),
      home,
      globalHooksPath: readGlobalHooksPath(),
      env: process.env,
      configLine: config.kind === 'refused' ? config.line : undefined,
      rulesDirectory,
      rules: readRules(rulesDirectory),
    });

    stop(line);
  } catch (error) {
    fail(`crashed: ${ getFirstLine(error) }; tell the person`);
  }
}

function readStamp(home: string): string | undefined {
  try {
    return readFileSync(getStampPath(home), 'utf8').trim();
  } catch {
    return undefined;
  }
}

function readSettings(path: string): ProjectSettings {
  return { path, text: readMissing(() => readFileSync(path, 'utf8')) };
}

// Each regular .md file of the rules directory with its text, the files the
// install writes and removes; undefined when the directory is missing.
function readRules(rulesDirectory: string): Map<string, string> | undefined {
  const entries = readMissing(() => readdirSync(rulesDirectory, { withFileTypes: true }));

  return entries === undefined
    ? undefined
    : new Map(entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(RULE_EXTENSION))
      .map((entry) => [entry.name, readFileSync(join(rulesDirectory, entry.name), 'utf8')]));
}

// What read returns, or undefined when its path is missing; any other read
// error is a defect to report.
function readMissing<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return undefined;
    }

    throw error;
  }
}

// writeSync, because process.exit can drop a pending write to a pipe.
function stop(line: string | undefined): never {
  if (line !== undefined) {
    const output = {
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: line },
    };

    writeSync(process.stdout.fd, `${ JSON.stringify(output) }\n`);
  }

  process.exit(0);
}

function fail(detail: string): never {
  writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, detail) }\n`);
  process.exit(2);
}

main();
