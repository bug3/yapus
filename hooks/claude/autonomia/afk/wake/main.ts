import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import type { InvalidState } from '../../../../shared/state/resolve-state-directory.ts';
import { getRunStateDirectory } from '../state/get-run-state-directory.ts';
import { type Clock, type Input, judgeWake, type Wake } from './judge-wake.ts';

const PROGRAM = 'autonomia afk wake';
const LIMIT_SECONDS = 5;
const CLOCK: Clock = {
  now: () => new Date().toISOString(),
  sleep: async (milliseconds) => {
    await sleep(milliseconds);
  },
};

// Always exit 0, and the wake text on stdout only to wake: the registered
// command turns that text into the exit 2 that wakes the session, so a crash,
// a cut at the hook's timeout or a missing run.sh never wakes it. A failure
// goes to stderr, which the registered command sends to the stop hook's error
// log.
async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);

    if (input === undefined) {
      stop({ kind: 'rest', detail: `no input within ${ String(LIMIT_SECONDS) } seconds` });
    }

    stop('kind' in input ? { kind: 'rest', detail: input.detail } : await judgeWake(input, CLOCK));
  } catch (error) {
    stop({ kind: 'rest', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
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
function stop(wake: Wake): never {
  if (wake.kind === 'wake') {
    writeSync(process.stdout.fd, `${ wake.text }\n`);
  } else if (wake.detail !== undefined) {
    writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, wake.detail) }\n`);
  }

  process.exit(0);
}

await main();
