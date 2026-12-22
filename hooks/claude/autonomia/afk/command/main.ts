import { writeSync } from 'node:fs';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import type { InvalidState } from '../../../../shared/state/resolve-state-directory.ts';
import { getOutcome, type Input, type Outcome } from './get-outcome.ts';
import { getRunStateDirectory } from '../state/get-run-state-directory.ts';

const PROGRAM = 'autonomia afk command';

async function main(): Promise<void> {
  try {
    const input = readInput();

    stop('kind' in input ? { kind: 'failure', detail: input.detail } : await getOutcome(input));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
  }
}

// The data dir and the session id come from the skill's shell line; the
// handover text never passes through it, since the shell would read it.
function readInput(): Input | InvalidState {
  const [pluginDataDir, ...args] = process.argv.slice(2);
  const state = getRunStateDirectory(pluginDataDir, process.env);

  if (state.kind === 'invalid') {
    return state;
  }

  return {
    pluginDataDir,
    dataDir: state.kind === 'resolved' ? state.path : undefined,
    args,
    env: process.env,
    time: new Date().toISOString(),
  };
}

function stop(outcome: Outcome): never {
  process.exit(write(outcome));
}

// writeSync, because process.exit can drop a pending write to a pipe.
function write(outcome: Outcome): 0 | 2 {
  switch (outcome.kind) {
    case 'text':
      writeSync(process.stdout.fd, outcome.text);

      return 0;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, outcome.detail) }\n`);

      return 2;
  }
}

await main();
