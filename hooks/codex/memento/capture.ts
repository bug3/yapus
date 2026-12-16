import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { type Fields, readRecord } from '../../shared/files/read-record.ts';
import { withLock } from '../../shared/files/with-lock.ts';
import { writeRecord } from '../../shared/files/write-record.ts';
import { parseLines } from '../../shared/handoff/session-log.ts';
import { isRecord } from '../../shared/is-record.ts';
import { appendPlanLine } from '../../shared/plan-link/append-plan-line.ts';
import { getPlanFile } from '../../shared/plan-link/get-plan-file.ts';
import { findSessionFile } from '../../shared/sessions/find-session-file.ts';
import { getSessionPath } from '../../shared/sessions/get-session-path.ts';
import { prepareMonthDirectory } from '../../shared/sessions/prepare-month-directory.ts';
import { patchFiles } from '../ordo/paths/patch-files.ts';
import type { Hook } from '../session/read-hook.ts';

const AUTOMATIC = /^\s*<(?:hook_prompt|task-notification|subagent|environment_context|turn_aborted|system-reminder|send_user_message_question_reply)\b/iu;

export function typed(input: Fields): input is Fields & { prompt: string } {
  return typeof input.prompt === 'string' && input.prompt.trim() !== ''
    && typeof input.turn_id === 'string' && input.turn_id !== ''
    && input.agent_id === undefined && input.agent_type === undefined
    && input.parent_thread_id === undefined && input.is_automatic !== true
    && !AUTOMATIC.test(input.prompt);
}

export function logId(session: string): string {
  return `codex-${ session }`;
}

function proof(runtime: string, time: string, text: string): string {
  const digest = createHash('sha256').update(JSON.stringify([time, text])).digest('hex');

  return join(runtime, 'memento/proof', digest);
}

export function witnessed(runtime: string, time: string, text: string): boolean {
  return existsSync(proof(runtime, time, text));
}

export function capture(hook: Hook, project: string, time: string): string | undefined {
  const { input, session, runtime, event } = hook;
  const id = logId(session);
  const active = join(runtime, 'memento/active.json');

  if (!existsSync(active) || readRecord(active).initial !== hook.initial) {
    return undefined;
  }

  const base = join(project, '.yapus');
  const sessions = join(base, 'sessions');

  if ([base, sessions].some((file) => lstatSync(file,
    { throwIfNoEntry: false })?.isSymbolicLink() === true)) {
    throw new Error('Refusing a linked log directory');
  }

  return withLock(join(runtime, 'memento'), () => {
    const known = findSessionFile(project, id);

    if (known.kind === 'failure') {
      throw new Error(known.detail);
    }

    if (event === 'UserPromptSubmit' && typed(input)) {
      const path = known.kind === 'file' ? known.path : getSessionPath(project, id, time);
      const owner = dirname(dirname(path));

      if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true) {
        throw new Error('Refusing a linked session file');
      }

      prepareMonthDirectory(project, dirname(path).split('/').at(-1) ?? '');

      if (realpathSync(owner) !== owner || realpathSync(dirname(path)) !== dirname(path)
        || (existsSync(path) && realpathSync(path) !== path)) {
        throw new Error('Session logs must stay under the original project');
      }

      const { turn_id: turn, prompt } = input;
      const entries = known.kind === 'file' ? parseLines(readFileSync(path, 'utf8')) : [];
      const prior = entries.find((row) => row.turn === turn && row.prompt === prompt);

      if (prior === undefined) {
        const row = { client: 'codex', session, time, turn, prompt };

        appendFileSync(path, `${ JSON.stringify(row) }\n`, { mode: 0o600 });
        writeRecord(proof(runtime, time, prompt), { turn });
      }

      return path;
    }

    if (known.kind === 'file' && realpathSync(known.path) !== known.path) {
      throw new Error('Refusing a linked session file');
    }

    if (known.kind === 'file' && event === 'PostToolUse') {
      linkPlans(hook, { project, path: known.path }, time);
    }

    return known.kind === 'file' ? known.path : undefined;
  });
}

function linkPlans(hook: Hook, log: { project: string; path: string }, time: string): void {
  const { input } = hook;
  const call = input.tool_input;

  if (input.tool_name !== 'apply_patch' || !isRecord(call) || typeof call.command !== 'string'
    || input.tool_response === undefined || input.error !== undefined) {
    return;
  }

  for (const file of patchFiles(call.command)) {
    const path = resolve(String(input.cwd), file.after);
    const plan = getPlanFile(log.project, path);

    if (plan !== undefined && !file.isDeleted && existsSync(path) && realpathSync(path) === path
      && file.added.length > 0) {
      const stored = readFileSync(path, 'utf8');

      if (file.added.every((line) => stored.includes(line))) {
        appendPlanLine(log.path, time, plan);
      }
    }
  }
}
