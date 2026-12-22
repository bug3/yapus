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

const PROGRAM = 'orchestra resume';
const LIMIT_SECONDS = 5;

async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);

    stop(input === undefined
      ? { kind: 'failure', detail: `no input within ${ String(LIMIT_SECONDS) } seconds; retry` }
      : getAnswer(input));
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
    time: new Date().toISOString(),
  };
}

// The program's answer, or its failure when the state directory is invalid.
function getAnswer(input: Input | InvalidState): Outcome {
  return 'kind' in input ? { kind: 'failure', detail: input.detail } : getOutcome(input);
}

function stop(outcome: Outcome): never {
  process.exit(write(outcome));
}

// Exit 2 after a tool call stops nothing; it shows the agent the reason on
// stderr. writeSync, because process.exit can drop a pending write to a pipe.
function write(outcome: Outcome): 0 | 2 {
  switch (outcome.kind) {
    case 'recorded':
    case 'skipped':
      return 0;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, outcome.detail) }\n`);

      return 2;
  }
}

await main();
