import { text } from 'node:stream/consumers';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { getAllowReason } from './get-allow-reason.ts';

const LIMIT_SECONDS = 5;

try {
  const input = await getWithinLimit(text(process.stdin), LIMIT_SECONDS);

  if (input === undefined) {
    process.exit(0);
  }

  const permissionDecisionReason = getAllowReason(JSON.parse(input), process.env);

  if (permissionDecisionReason !== undefined) {
    const hookSpecificOutput = {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      permissionDecisionReason,
    };

    process.stdout.write(`${ JSON.stringify({ hookSpecificOutput }) }\n`);
  }
} catch {
  // Leave the decision to the person's permissions.
}
