import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { getRecordDirectory } from '../store/get-record-directory.ts';
import { getOutcome, type Input, NOT_WRITTEN, type Outcome } from './get-outcome.ts';

const PROGRAM = 'delegator decisions capture';
const LIMIT_SECONDS = 5;

async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);
    const late = `no input within ${ String(LIMIT_SECONDS) } seconds; ${ NOT_WRITTEN }`;

    stop(input === undefined ? { kind: 'failure', detail: late } : getOutcome(input));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; fix the hook` });
  }
}

async function readInput(): Promise<Input> {
  return {
    stdinText: await text(process.stdin),
    projectRoot: process.env.CLAUDE_PROJECT_DIR,
    recordDirectory: getRecordDirectory(process.env),
    time: new Date().toISOString(),
  };
}

function stop(outcome: Outcome): never {
  process.exit(write(outcome));
}

// Exit 2 after a tool call stops nothing; it shows the agent the reason on
// stderr, and the registered command's `|| exit 0` keeps even that from the
// call. writeSync, because process.exit can drop a pending write to a pipe.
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
