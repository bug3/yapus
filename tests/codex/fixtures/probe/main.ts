import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const HOME = process.env.HOME ?? '';
const RECORD = join(HOME, 'events');
const hook: unknown = JSON.parse(readFileSync(0, 'utf8'));

if (typeof hook !== 'object' || hook === null || !('hook_event_name' in hook)) {
  throw new Error('Invalid fixture input');
}

const event = hook.hook_event_name;
const tool = 'tool_name' in hook ? hook.tool_name : undefined;
const RULE = readFileSync(join(import.meta.dirname, 'rule'), 'utf8');

function first(name: string): boolean {
  const key = join(HOME, name);
  const isNew = !existsSync(key);

  writeFileSync(key, '');

  return isNew;
}

const output: Record<string, unknown> = {};

appendFileSync(RECORD, `${ JSON.stringify(hook) }\n`);

if (event === 'PreToolUse') {
  const isRetry = existsSync(join(HOME, 'retry'));

  if (tool === 'Bash' || tool === 'apply_patch') {
    output.hookSpecificOutput = { hookEventName: event, additionalContext: RULE };
  }

  if (tool === 'apply_patch' && isRetry && first('patch')) {
    output.hookSpecificOutput = {
      hookEventName: event, permissionDecision: 'deny',
      permissionDecisionReason: `${ RULE } Retry`,
    };
  }

  if (tool === 'spawn_agent' && !first('spawn')) {
    output.hookSpecificOutput = {
      hookEventName: event, permissionDecision: 'deny',
      permissionDecisionReason: 'fixture-limit',
    };
  }
}

if (event === 'Stop' && existsSync(join(HOME, 'continue')) && first('stop')) {
  output.decision = 'block';
  output.reason = 'fixture-automatic';
}

process.stdout.write(JSON.stringify(output));
