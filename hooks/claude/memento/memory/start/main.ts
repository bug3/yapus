import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { getRecordConfig } from '../../../shared/decisions/store/get-record-directory.ts';
import {
  type InvalidState,
  resolveStateDirectory,
} from '../../../../shared/state/resolve-state-directory.ts';
import { isSessionOff } from '../../../shared/policy/is-session-off.ts';
import { type Context, getContext, type Input, NOT_GIVEN } from './get-context.ts';

const PROGRAM = 'memento memory start';
const LIMIT_SECONDS = 5;

async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);
    const late = `no input within ${ String(LIMIT_SECONDS) } seconds; ${ NOT_GIVEN }`;

    stop(input === undefined ? { kind: 'failure', detail: late } : getAnswer(input));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; fix the hook` });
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
    isOff: isSessionOff(stdinText, state.kind === 'resolved' ? state.path : undefined),
    projectRoot: process.env.CLAUDE_PROJECT_DIR,
    configDirectory: getRecordConfig(process.env),
    now: new Date(),
  };
}

// The program's answer, or its failure when the state directory is invalid.
function getAnswer(input: Input | InvalidState): Context {
  return 'kind' in input ? { kind: 'failure', detail: input.detail } : getContext(input);
}

function stop(context: Context): never {
  process.exit(write(context));
}

// writeSync, because process.exit can drop a pending write to a pipe. Exit
// 2 at SessionStart cannot stop the session; it shows the person the error.
function write(context: Context): 0 | 2 {
  switch (context.kind) {
    case 'silence':
      return 0;
    case 'output':
      writeSync(process.stdout.fd, `${ context.json }\n`);

      return 0;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, context.detail) }\n`);

      return 2;
  }
}

await main();
