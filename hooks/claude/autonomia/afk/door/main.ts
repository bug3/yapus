import { writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import type { InvalidState } from '../../../../shared/state/resolve-state-directory.ts';
import { formatDoorOutput } from './format-door-output.ts';
import {
  type DoorAnswer,
  getDoorAnswer,
  getInvalidStateAnswer,
  type Input,
} from './get-door-answer.ts';
import { getRunStateDirectory } from '../state/get-run-state-directory.ts';

const PROGRAM = 'autonomia afk door';
const LIMIT_SECONDS = 5;

// A call whose state directory is invalid: its stdin, the plugin's data
// directory and why.
type InvalidCall = InvalidState & Pick<Input, 'stdinText' | 'pluginDataDir'>;

async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);
    const late = `no input within ${ String(LIMIT_SECONDS) } seconds; retry`;

    stop(input === undefined ? { kind: 'failure', detail: late } : await getAnswer(input));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
  }
}

async function readInput(): Promise<Input | InvalidCall> {
  const stdinText = await text(process.stdin);
  const pluginDataDir = process.env.CLAUDE_PLUGIN_DATA;
  const state = getRunStateDirectory(pluginDataDir, process.env);

  if (state.kind === 'invalid') {
    return { ...state, stdinText, pluginDataDir };
  }

  return {
    stdinText,
    pluginDataDir,
    dataDir: state.kind === 'resolved' ? state.path : undefined,
    home: homedir(),
    env: process.env,
    platform: process.platform,
    time: new Date().toISOString(),
  };
}

async function getAnswer(input: Input | InvalidCall): Promise<DoorAnswer> {
  return 'kind' in input ? getInvalidStateAnswer(input, input.detail) : getDoorAnswer(input);
}

function stop(answer: DoorAnswer): never {
  process.exit(write(answer));
}

// A decision leaves at exit 0 as the JSON of its event, and exit 2 is kept
// for a failure, which the registered command turns into a block while a run
// is active on the machine and into a pass when none is. writeSync, because
// process.exit can drop a pending write to a pipe.
function write(answer: DoorAnswer): 0 | 2 {
  switch (answer.kind) {
    case 'silence':
      return 0;
    case 'decision':
      writeSync(process.stdout.fd, `${ formatDoorOutput(answer.event, answer.decision) }\n`);

      return 0;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, answer.detail) }\n`);

      return 2;
  }
}

await main();
