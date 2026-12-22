import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { resolveStateDirectory } from '../../../../shared/state/resolve-state-directory.ts';
import { getReturnVerdict, type Input, type ReturnVerdict } from './get-return-verdict.ts';

const PROGRAM = 'orchestra return';
const LIMIT_SECONDS = 5;

async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);

    stop(input === undefined
      ? { kind: 'shorten', detail: `no input within ${ String(LIMIT_SECONDS) } seconds; retry` }
      : getReturnVerdict(input));
  } catch (error) {
    stop({ kind: 'shorten', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
  }
}

// An invalid state directory, which the subagent cannot repair, is written to
// stderr and judged as an unconfigured one, so the stop is judged but not
// logged.
async function readInput(): Promise<Input> {
  const stdinText = await text(process.stdin);
  const state = resolveStateDirectory(process.env.CLAUDE_PLUGIN_DATA, process.env);

  if (state.kind === 'invalid') {
    writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, state.detail) }\n`);
  }

  return {
    stdinText,
    projectRoot: process.env.CLAUDE_PROJECT_DIR,
    dataDir: state.kind === 'resolved' ? state.path : undefined,
    time: new Date().toISOString(),
  };
}

function stop(verdict: ReturnVerdict): never {
  process.exit(write(verdict));
}

// Exit 2 keeps the subagent running and gives it the reason on stderr.
// writeSync, because process.exit can drop a pending write to a pipe.
function write(verdict: ReturnVerdict): 0 | 2 {
  switch (verdict.kind) {
    case 'pass':
      return 0;
    case 'repeat':
      writeSync(process.stderr.fd, `${ verdict.detail }\n`);

      return 2;
    case 'shorten':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, verdict.detail) }\n`);

      return 2;
  }
}

await main();
