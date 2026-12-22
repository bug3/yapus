import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import type { InvalidState } from '../../../../shared/state/resolve-state-directory.ts';
import { getOutcome, type Input, type Outcome } from './get-outcome.ts';
import { getRunStateDirectory } from '../state/get-run-state-directory.ts';

const PROGRAM = 'autonomia afk prompt';
const LIMIT_SECONDS = 5;

async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);
    const late = `no input within ${ String(LIMIT_SECONDS) } seconds; an /afk prompt would `
      + 'not be read';

    stop(input === undefined ? { kind: 'failure', detail: late } : getAnswer(input));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
  }
}

async function readInput(): Promise<Input | InvalidState> {
  const stdinText = await text(process.stdin);
  const pluginDataDir = process.env.CLAUDE_PLUGIN_DATA;
  const state = getRunStateDirectory(pluginDataDir, process.env);

  if (state.kind === 'invalid') {
    return state;
  }

  return {
    stdinText,
    pluginDataDir,
    dataDir: state.kind === 'resolved' ? state.path : undefined,
    projectRoot: process.env.CLAUDE_PROJECT_DIR,
    env: process.env,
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

// A refusal is a block in JSON at exit 0, since the registered command turns
// any failure into exit 0 so that a broken hook never keeps a prompt from the
// person. writeSync, because process.exit can drop a pending write to a pipe.
function write(outcome: Outcome): 0 | 2 {
  switch (outcome.kind) {
    case 'silence':
      return 0;
    case 'block':
      writeSync(process.stdout.fd, `${ formatBlock(outcome.detail) }\n`);

      return 0;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, outcome.detail) }\n`);

      return 2;
  }
}

function formatBlock(detail: string): string {
  return JSON.stringify({ decision: 'block', reason: formatMessage(PROGRAM, detail) });
}

await main();
