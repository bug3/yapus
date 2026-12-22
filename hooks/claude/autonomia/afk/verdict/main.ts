import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import type { InvalidState } from '../../../../shared/state/resolve-state-directory.ts';
import { type Input, recordVerdict } from './record-verdict.ts';
import { getRunStateDirectory } from '../state/get-run-state-directory.ts';

const PROGRAM = 'autonomia afk verdict';
const LIMIT_SECONDS = 5;

// Always exit 0: an exit 2 would send the reviewer back to work on a stop it
// cannot change. A failure goes to stderr, and the item stays unjudged.
async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);

    if (input === undefined) {
      stop(`no input within ${ String(LIMIT_SECONDS) } seconds`);
    }

    if ('kind' in input) {
      stop(input.detail);
    }

    recordVerdict(input);
    stop(undefined);
  } catch (error) {
    stop(`crashed: ${ getFirstLine(error) }; tell the person`);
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

// writeSync, because process.exit can drop a pending write to a pipe.
function stop(failure: string | undefined): never {
  if (failure !== undefined) {
    writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, failure) }\n`);
  }

  process.exit(0);
}

await main();
