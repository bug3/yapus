import { text } from 'node:stream/consumers';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { getUpdatedInput } from './get-updated-input.ts';

const LIMIT_SECONDS = 5;

async function main(): Promise<void> {
  const input = await getWithinLimit(text(process.stdin), LIMIT_SECONDS);

  if (input === undefined) {
    process.exit(0);
  }

  const updatedInput = getUpdatedInput(JSON.parse(input), process.env);

  if (updatedInput !== undefined) {
    const hookSpecificOutput = { hookEventName: 'PreToolUse', updatedInput };

    process.stdout.write(`${ JSON.stringify({ hookSpecificOutput }) }\n`);
  }
}

try {
  await main();
} catch {
  // A failure to add the mode must not block the workflow.
}
