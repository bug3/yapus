import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { getContext } from './get-context.ts';

const LIMIT_SECONDS = 5;

async function main(): Promise<void> {
  const input = await getWithinLimit(text(process.stdin), LIMIT_SECONDS);

  if (input === undefined) {
    fail();
  }

  const additionalContext = getContext(JSON.parse(input), process.env);

  if (additionalContext !== undefined) {
    const hookSpecificOutput = { hookEventName: 'SessionStart', additionalContext };

    process.stdout.write(`${ JSON.stringify({ hookSpecificOutput }) }\n`);
  }
}

function fail(): never {
  const line = formatMessage('orchestra hybrid start', 'cannot read the start or rules; retry');

  writeSync(process.stderr.fd, `${ line }\n`);
  process.exit(2);
}

try {
  await main();
} catch {
  fail();
}
