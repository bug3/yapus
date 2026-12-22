import { readFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { formatMessage } from '../../../shared/format-message.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import {
  NO_STATE_DIRECTORY,
  resolveStateDirectory,
  type StateDirectory,
} from '../../../shared/state/resolve-state-directory.ts';
import { RETURN_WORDS_PATH, readReturnWords } from '../contract/read-return-words.ts';
import { AGENTS, getAgentsPath } from '../record-agent-row.ts';
import { BUG_HUNT, type BugHunt } from '../../../shared/settings/read-bug-hunt.ts';
import { readSettingFile } from '../../../shared/settings/read-setting-file.ts';
import { getSettingPath } from '../../../shared/settings/resolve-setting.ts';
import { CLAUDE_FOLDER } from '../../../shared/store/layout/harness-homes.ts';
import { getReport } from './get-report.ts';

const PROGRAM = 'orchestra report';
// Where Claude Code keeps the data of a plugin installed from the yapus
// marketplace, when neither the argument nor CLAUDE_PLUGIN_DATA names it.
const DEFAULT_DATA_DIR = join(homedir(), CLAUDE_FOLDER, 'plugins', 'data', 'orchestra-yapus');

type Outcome =
  | { readonly kind: 'report'; readonly markdown: string }
  | { readonly kind: 'failure'; readonly detail: string };

// Where the record is: a directory the argument names, or the state
// directory taken from a plugin data directory.
type Source = { readonly kind: 'argument'; readonly path: string } | StateDirectory;

const UNCONFIGURED = `${ NO_STATE_DIRECTORY }; give the state directory as the argument`;

function main(): void {
  try {
    stop(getOutcome(readInput()));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
  }
}

// The directory of the record: the argument, a state directory as given,
// else the state directory of CLAUDE_PLUGIN_DATA, else that of the default
// directory.
function readInput(): Source {
  const [, , argument] = process.argv;

  if (argument !== undefined) {
    return { kind: 'argument', path: argument };
  }

  return resolveStateDirectory(process.env.CLAUDE_PLUGIN_DATA ?? DEFAULT_DATA_DIR, process.env);
}

function getOutcome(source: Source): Outcome {
  switch (source.kind) {
    case 'unconfigured':
      return { kind: 'failure', detail: UNCONFIGURED };
    case 'invalid':
      return { kind: 'failure', detail: source.detail };
    case 'argument':
    case 'resolved':
      return getRecordReport(source.path);
  }
}

function getRecordReport(dataDir: string): Outcome {
  const words = readReturnWords(RETURN_WORDS_PATH);

  if ('violation' in words) {
    return { kind: 'failure', detail: words.violation };
  }

  const path = getSettingPath(dataDir, AGENTS);
  let text: string;

  try {
    text = readFileSync(getAgentsPath(dataDir), 'utf8');
  } catch (error) {
    return { kind: 'failure', detail: `cannot read ${ path }: ${ getFirstLine(error) }` };
  }

  const markdown = getReport(path, text, { words, bugHunt: readGlobalBugHunt(dataDir) });

  return { kind: 'report', markdown };
}

// The person's global bug hunt switch, <dataDir>/bug-hunt, since the report
// has no session; a missing or invalid file, or one that cannot be read,
// reads as the fallback, off.
function readGlobalBugHunt(dataDir: string): BugHunt {
  const path = getSettingPath(dataDir, BUG_HUNT);

  try {
    const file = readSettingFile(path, BUG_HUNT.parse);

    return file.kind === 'value' ? file.value : BUG_HUNT.fallback;
  } catch {
    return BUG_HUNT.fallback;
  }
}

function stop(outcome: Outcome): never {
  process.exit(write(outcome));
}

// writeSync, because process.exit can drop a pending write to a pipe.
function write(outcome: Outcome): 0 | 2 {
  switch (outcome.kind) {
    case 'report':
      writeSync(process.stdout.fd, outcome.markdown);

      return 0;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, outcome.detail) }\n`);

      return 2;
  }
}

main();
