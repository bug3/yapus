import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import type { InvalidState } from '../../../../shared/state/resolve-state-directory.ts';
import { getOutcome, type Input, type Outcome } from './get-outcome.ts';
import { getRunStateDirectory } from '../state/get-run-state-directory.ts';

const PROGRAM = 'autonomia afk recall';
const LIMIT_SECONDS = 5;
const NOT_GIVEN_BACK = 'the afk run is not given back';

async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);
    const late = `no input within ${ String(LIMIT_SECONDS) } seconds; ${ NOT_GIVEN_BACK }`;

    stop(input === undefined ? { kind: 'failure', detail: late } : await getAnswer(input));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
  }
}

async function readInput(): Promise<Input | InvalidState> {
  const stdinText = await text(process.stdin);
  const state = getRunStateDirectory(process.env.CLAUDE_PLUGIN_DATA, process.env);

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
async function getAnswer(input: Input | InvalidState): Promise<Outcome> {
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
