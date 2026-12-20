import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../shared/get-first-line.ts';
import { type Hook, readHook } from './read-hook.ts';
import { type Fields, readRecord } from '../../shared/files/read-record.ts';
import { writeRecord } from '../../shared/files/write-record.ts';

type Answer = Fields | undefined;

export type Handler = (hook: Hook) => Answer | Promise<Answer>;

export async function runHook(handle?: Handler): Promise<void> {
  try {
    const hook = readHook(readRecord(0), process.env);
    const output = await handleEvent(hook, handle);

    if (output !== undefined) {
      process.stdout.write(`${ JSON.stringify(output) }\n`);
    }
  } catch (error) {
    process.stderr.write(`Yapus hook failed. Check the installation. ${ getFirstLine(error) }\n`);
    process.exitCode = 2;
  }
}

export function handleEvent(hook: Hook, handle?: (input: Hook) => Answer): Answer;

export function handleEvent(hook: Hook, handle?: Handler): ReturnType<Handler>;

export function handleEvent(hook: Hook, handle?: Handler): ReturnType<Handler> {
  const { runtime, initial, plugin, version, event, input } = hook;
  const path = join(runtime, plugin, 'active.json');
  const isRoot = input.agent_id === undefined && input.agent_type === undefined
    && input.parent_thread_id === undefined;

  if (event === 'SessionEnd') {
    rmSync(path, { force: true });

    return handle?.(hook);
  }

  if (event === 'SessionStart') {
    // Automatic compaction continues a turn without another UserPromptSubmit.
    // Keep its verified prompt, but invalidate every earlier tool registration.
    const prior = isRoot && input.source === 'compact' && existsSync(path)
      ? readRecord(path) : undefined;
    const turn = prior?.format === 1 && prior.initial === initial && prior.version === version
      && typeof prior.epoch === 'string' && typeof prior.turn === 'string' && prior.turn !== ''
      && (input.turn_id === undefined || input.turn_id === prior.turn) ? prior.turn : undefined;

    writeRecord(path, { format: 1, initial, version, epoch: randomUUID(), turn });
  }

  if (event === 'UserPromptSubmit' && isRoot) {
    if (existsSync(path)) {
      const prior = readRecord(path);

      if (prior.version === version) {
        writeRecord(path, { ...prior, turn: input.turn_id });
      }
    }

    // Autonomia checks dependencies after parsing a start so recovery stays available.
    const notice = plugin === 'autonomia' ? undefined : dependencyNotice(hook);

    if (notice !== undefined) {
      return { ...context(event, notice), systemMessage: notice };
    }
  }

  return handle?.(hook);
}

export function dependencyNotice(hook: Hook): string | undefined {
  const { runtime, initial, plugin, dependencies } = hook;
  const missing = dependencies.filter((name) => !isActive(runtime, name, initial));

  return missing.length === 0 ? undefined
    : `Yapus ${ plugin } needs ${ missing.join(', ') }. Install ${ plugin } `
      + 'with its dependencies, review the hooks and restart the session.';
}

export function isActive(runtime: string, name: string, initial: string): boolean {
  const path = join(runtime, name, 'active.json');

  if (!existsSync(path)) {
    return false;
  }

  const stamp = readRecord(path);

  return stamp.format === 1 && stamp.initial === initial && typeof stamp.epoch === 'string';
}

export function context(event: string, text: string): Fields {
  return { hookSpecificOutput: { hookEventName: event, additionalContext: text } };
}

export function deny(reason: string): Fields {
  return { hookSpecificOutput: {
    hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason,
  } };
}
