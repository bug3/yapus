import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import type { InvalidState } from '../../../../shared/state/resolve-state-directory.ts';
import { killRunningCommands } from '../finish/run-finish-command.ts';
import { runClaude } from '../limit/read-weekly-limit.ts';
import { getStopAnswer, type Input, type StopAnswer } from './get-stop-answer.ts';
import { getRunStateDirectory } from '../state/get-run-state-directory.ts';

const PROGRAM = 'autonomia afk stop';
const LIMIT_SECONDS = 5;
const BLOCK = 'block';
// The signals that end the program before the commands of its finish check:
// the hook cut at its timeout, an interrupt, a closed terminal.
const ENDING_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const;

async function main(): Promise<void> {
  for (const signal of ENDING_SIGNALS) {
    process.once(signal, () => {
      endBySignal(signal);
    });
  }

  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);
    const late = `no input within ${ String(LIMIT_SECONDS) } seconds; the stop is let through`;

    stop(input === undefined ? { kind: 'pass', detail: late } : await getAnswer(input));
  } catch (error) {
    stop({ kind: 'pass', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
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
    env: process.env,
    time: new Date().toISOString(),
    readLimit: runClaude,
  };
}

// The hook's answer, or a pass with the failure when the state directory is
// invalid, since a stop the hook cannot judge is let through.
async function getAnswer(input: Input | InvalidState): Promise<StopAnswer> {
  return 'kind' in input ? { kind: 'pass', detail: input.detail } : getStopAnswer(input);
}

// Kills the commands still running, each in a group of its own that the
// signal does not reach, then ends the program by the same signal, its
// handler gone.
function endBySignal(signal: NodeJS.Signals): void {
  killRunningCommands();
  process.kill(process.pid, signal);
}

function stop(answer: StopAnswer): never {
  write(answer);
  process.exit(0);
}

// Every answer leaves at exit 0, a block as JSON on stdout, never exit 2,
// which Claude Code takes as a non-blocking error when the script is
// missing; a notice goes as systemMessage, which the screen shows, beside a
// block or alone. The detail goes to stderr, which the registered command
// sends to the hook's error log. writeSync, because process.exit can drop a
// pending write to a pipe.
function write(answer: StopAnswer): void {
  if (answer.kind === 'block') {
    const { reason, notice } = answer;
    const block = notice === undefined
      ? { decision: BLOCK, reason }
      : { decision: BLOCK, reason, systemMessage: notice };

    writeSync(process.stdout.fd, `${ JSON.stringify(block) }\n`);
  } else if (answer.notice !== undefined) {
    writeSync(process.stdout.fd, `${ JSON.stringify({ systemMessage: answer.notice }) }\n`);
  }

  if (answer.detail !== undefined) {
    writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, answer.detail) }\n`);
  }
}

await main();
