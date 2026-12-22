import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { getContext } from './get-context.ts';

const LIMIT_SECONDS = 5;

async function main(): Promise<void> {
  const input = await getWithinLimit(text(process.stdin), LIMIT_SECONDS);
  const additionalContext = getContext(JSON.parse(input ?? '{}'), process.env);

  if (additionalContext === undefined) {
    fail();
  }

  const hookSpecificOutput = { hookEventName: 'SubagentStart', additionalContext };

  process.stdout.write(`${ JSON.stringify({ hookSpecificOutput }) }\n`);
}

function fail(): never {
  const line = formatMessage('orchestra codex start', 'cannot read the start or state; retry');

  writeSync(process.stderr.fd, `${ line }\n`);
  process.exit(2);
}

try {
  await main();
} catch {
  fail();
}
