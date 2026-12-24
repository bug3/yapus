import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../shared/format-message.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../shared/get-within-limit.ts';
import { type Context, CONTRACT_PATH, getContext } from './get-context.ts';
import { readRules } from './read-rules.ts';

const PROGRAM = 'orchestra contract';
const LIMIT_SECONDS = 5;

async function main(): Promise<void> {
  try {
    const { CLAUDE_PROJECT_DIR: projectDir = '', HOME: home = '' } = process.env;
    const stdinText = await getWithinLimit(text(process.stdin), LIMIT_SECONDS) ?? '';
    const rules = await readRules(stdinText, { projectDir, home, env: process.env });

    stop(getContext(CONTRACT_PATH, rules));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
  }
}

function stop(context: Context): never {
  process.exit(write(context));
}

// writeSync, because process.exit can drop a pending write to a pipe. Exit
// 2 at SubagentStart cannot stop the subagent; it shows the person the error.
function write(context: Context): 0 | 2 {
  switch (context.kind) {
    case 'output':
      writeSync(process.stdout.fd, `${ context.json }\n`);

      return 0;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, context.detail) }\n`);

      return 2;
  }
}

await main();
