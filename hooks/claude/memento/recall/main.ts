import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../shared/format-message.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../shared/get-within-limit.ts';
import {
  type InvalidState,
  resolveStateDirectory,
} from '../../../shared/state/resolve-state-directory.ts';
import { getOutcome, type Input, type Outcome } from './get-outcome.ts';

const PROGRAM = 'memento recall';
const LIMIT_SECONDS = 5;
const NOT_RECALLED = 'the prompts are not recalled';

async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);
    const late = `no input within ${ String(LIMIT_SECONDS) } seconds; ${ NOT_RECALLED }`;

    stop(input === undefined ? { kind: 'failure', detail: late } : getAnswer(input));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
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
  };
}

// The program's answer, or its failure when the state directory is invalid.
function getAnswer(input: Input | InvalidState): Outcome {
  return 'kind' in input ? { kind: 'failure', detail: input.detail } : getOutcome(input);
}

function stop(outcome: Outcome): never {
  process.exit(write(outcome));
}

// writeSync, because process.exit can drop a pending write to a pipe. Exit
// 2 at SessionStart cannot stop the session; it shows the person the error.
function write(outcome: Outcome): 0 | 2 {
  switch (outcome.kind) {
    case 'silence':
      return 0;
    case 'output':
      writeSync(process.stdout.fd, `${ outcome.json }\n`);

      return 0;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, outcome.detail) }\n`);

      return 2;
  }
}

await main();
