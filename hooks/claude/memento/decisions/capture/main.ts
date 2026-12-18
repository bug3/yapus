import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { resolveStateDirectory } from '../../../../shared/state/resolve-state-directory.ts';
import { getRecordDirectory } from '../../../shared/decisions/store/get-record-directory.ts';
import { getOutcome, type Input, NOT_WRITTEN, type Outcome } from './get-outcome.ts';

const PROGRAM = 'memento decisions capture';
const LIMIT_SECONDS = 5;

async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);
    const late = `no input within ${ String(LIMIT_SECONDS) } seconds; ${ NOT_WRITTEN }`;

    stop(input === undefined ? { kind: 'failure', detail: late } : getOutcome(input));
  } catch (error) {
    crash(error);
  }
}

// A state directory that cannot be taken only keeps the record command from
// being named, so it is read as none and the box is still written.
async function readInput(): Promise<Input> {
  const state = resolveStateDirectory(process.env.CLAUDE_PLUGIN_DATA, process.env);

  return {
    stdinText: await text(process.stdin),
    projectRoot: process.env.CLAUDE_PROJECT_DIR,
    recordDirectory: getRecordDirectory(process.env),
    dataDir: state.kind === 'resolved' ? state.path : undefined,
    time: new Date().toISOString(),
  };
}

function stop(outcome: Outcome): never {
  write(outcome);
  process.exit(0);
}

// A failure the capture expects goes to the person's screen as the hook's
// systemMessage with exit 0: under the registered command's `|| exit 0` a
// line on stderr reaches nobody (S1's added case). writeSync, because
// process.exit can drop a pending write to a pipe.
function write(outcome: Outcome): void {
  switch (outcome.kind) {
    case 'silence':
      return;
    case 'output':
      writeSync(process.stdout.fd, `${ outcome.json }\n`);

      return;
    case 'failure':
      writeSync(
        process.stdout.fd,
        `${ JSON.stringify({ systemMessage: formatMessage(PROGRAM, outcome.detail) }) }\n`,
      );
  }
}

// A defect of the program exits 2 with its cause on stderr, which the
// registered command's `|| exit 0` keeps from the call.
function crash(error: unknown): never {
  writeSync(
    process.stderr.fd,
    `${ formatMessage(PROGRAM, `crashed: ${ getFirstLine(error) }; fix the hook`) }\n`,
  );
  process.exit(2);
}

await main();
