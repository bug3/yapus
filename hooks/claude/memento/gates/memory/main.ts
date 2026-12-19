import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { getConfigDirectory } from '../../../../shared/state/get-config-directory.ts';
import { getRecordConfig } from '../../../shared/decisions/store/get-record-directory.ts';
import {
  type InvalidState,
  resolveStateDirectory,
} from '../../../../shared/state/resolve-state-directory.ts';
import { isSessionOff } from '../../../shared/policy/is-session-off.ts';
import { getVerdict, type Input, type Verdict } from './get-verdict.ts';

const PROGRAM = 'memento memory';
const LIMIT_SECONDS = 5;

async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);

    stop(input === undefined
      ? { kind: 'failure', detail: `no input within ${ String(LIMIT_SECONDS) } seconds; retry` }
      : getAnswer(input));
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
    configDirectory: getConfigDirectory(process.env),
    personConfigDirectory: getRecordConfig(process.env),
  };
}

// The program's answer, or its failure when the state directory is invalid.
function getAnswer(input: Input | InvalidState): Verdict {
  return 'kind' in input ? { kind: 'failure', detail: input.detail } : getVerdict(input);
}

function stop(verdict: Verdict): never {
  process.exit(write(verdict));
}

// A refusal leaves at exit 0 as the JSON that denies the call, and exit 2 is
// kept for a failure: the hook is registered so that every exit but 0 lets
// the write through. writeSync, because process.exit can drop a pending
// write to a pipe.
function write(verdict: Verdict): 0 | 2 {
  switch (verdict.kind) {
    case 'allow':
      return 0;
    case 'deny':
      writeSync(process.stdout.fd, `${ JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: verdict.reason,
        },
      }) }\n`);

      return 0;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, verdict.detail) }\n`);

      return 2;
  }
}

await main();
