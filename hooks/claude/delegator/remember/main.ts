import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../shared/format-message.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../shared/get-within-limit.ts';
import {
  type InvalidState,
  resolveStateDirectory,
} from '../../../shared/state/resolve-state-directory.ts';
import { getOutcome, type Input, type Outcome } from '../../shared/remember/get-outcome.ts';

const PROGRAM = 'memento remember';
const LIMIT_SECONDS = 5;
const NOT_WRITTEN = 'the prompt is not remembered';

async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);
    const late = `no input within ${ String(LIMIT_SECONDS) } seconds; ${ NOT_WRITTEN }`;

    stop(input === undefined ? { kind: 'failure', detail: late } : getAnswer(input));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; fix the hook` });
  }
}

async function readInput(): Promise<Input | InvalidState> {
  const stdinText = await text(process.stdin);
  const state = resolveStateDirectory(process.env.CLAUDE_PLUGIN_DATA, process.env);

  if (state.kind === 'invalid') {
    return state;
  }

  return {
    stdinText,
    dataDir: state.kind === 'resolved' ? state.path : undefined,
    projectRoot: process.env.CLAUDE_PROJECT_DIR,
    time: new Date().toISOString(),
  };
}

// The program's answer, or its failure when the state directory is invalid.
function getAnswer(input: Input | InvalidState): Outcome {
  return 'kind' in input ? { kind: 'failure', detail: input.detail } : getOutcome(input);
}

// Always exit 0, an exemption from CODE-4 for this program alone: exit 2 at
// UserPromptSubmit blocks the prompt, and a log that cannot write must not
// lock the person out. stdout stays empty, since it would reach the main agent.
// writeSync, because process.exit can drop a pending write to a pipe.
// A write to stderr that throws is dropped, so the exit always runs.

function stop(outcome: Outcome): never {
  if (outcome.kind === 'failure') {
    try {
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, outcome.detail) }\n`);
    } catch {
      // Nowhere left to say it; the prompt goes through.
    }
  }

  process.exit(0);
}

await main();
