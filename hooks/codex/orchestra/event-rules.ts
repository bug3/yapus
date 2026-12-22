import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type Fields, readRecord } from '../../shared/files/read-record.ts';
import { withLock } from '../../shared/files/with-lock.ts';
import { writeRecord } from '../../shared/files/write-record.ts';
import { holdsEvent, readGhEvents } from '../../shared/gh/read-gh-events.ts';
import { projectIdentity } from '../../shared/history/project-identity.ts';
import { isRecord } from '../../shared/is-record.ts';
import { formatRules } from '../../shared/memory/format-rules.ts';
import type { MemoryEvent } from '../../shared/memory/parse-event.ts';
import { readRuleEntries } from '../../shared/memory/read-entries.ts';
import type { Hook } from '../session/read-hook.ts';
import { requireOwners } from '../session/require-owners.ts';
import { context } from '../session/run-hook.ts';
import { snapshot } from './jobs/ledger.ts';

// The two lines of hooks/claude/orchestra/memory/handover/handover.md, a file that Codex's
// package does not hold.
const FORMAT = {
  heading: 'Memory rule <path> applies to this call:',
  pointer: 'Memory rule <path> applies to this call: <description> Read the file.',
  limit: 4800,
} as const;

export function eventRules(hook: Hook): Fields | undefined {
  const { input, runtime, initial, env } = hook;

  try {
    const matches = matchEvent(hook);

    if (matches === undefined || input.agent_id !== undefined) {
      return undefined;
    }

    requireOwners(runtime, initial, ['memento', 'orchestra']);

    const receipt = readRecord(join(runtime, 'memento/active.json'));

    if (receipt.turn !== input.turn_id) {
      return undefined;
    }

    const rules = readRuleEntries(projectIdentity(initial, env).primary).entries
      .filter(({ event, supersededBy }) => event !== undefined
        && supersededBy === undefined && matches(event));

    if (rules.length === 0) {
      return undefined;
    }

    const directory = join(runtime, 'orchestra/memory');
    const path = join(directory, 'handed.json');

    return withLock(directory, () => {
      const prior = existsSync(path) ? readRecord(path) : undefined;
      const paths = prior?.epoch === receipt.epoch ? prior?.paths : undefined;
      const handed = new Set(Array.isArray(paths) ? paths.map(String) : []);
      const output = formatRules(rules, FORMAT, handed);

      if (output === undefined) {
        return undefined;
      }

      writeRecord(path, { epoch: receipt.epoch, paths: [...handed, ...output.wholePaths] });

      return context(hook.event, output.text);
    });
  } catch {
    // Optional project memory never changes the verdict of the gate.
    return undefined;
  }
}

function matchEvent(hook: Hook): ((event: MemoryEvent) => boolean) | undefined {
  const { event, input } = hook;
  const tool = input.tool_input;

  if (!isRecord(tool)) {
    return undefined;
  }

  if (event === 'PreToolUse' && input.tool_name === 'Bash' && typeof tool.command === 'string'
    && tool.command.includes('gh')) {
    const calls = readGhEvents(tool.command);

    return calls.length === 0 ? undefined : (rule) => holdsEvent(calls, rule);
  }

  if (event === 'PostToolUse' && input.tool_name === 'mcp__yapus_orchestra__start') {
    const { jobs } = snapshot(join(hook.runtime, 'orchestra'));
    const job = jobs.find((entry) => entry.call === input.tool_use_id && entry.role === tool.role);

    if (job !== undefined) {
      return (rule) => rule.kind === 'launch' && rule.agentType === `orchestra:${ job.role }`;
    }
  }

  return undefined;
}
