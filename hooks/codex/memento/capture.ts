import { typed, promptProof } from '../session/prompt-proof.ts';
import { appendFileSync, existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { readRecord } from '../../shared/files/read-record.ts';
import { withLock } from '../../shared/files/with-lock.ts';
import { writeRecord } from '../../shared/files/write-record.ts';
import { parseLines } from '../../shared/handoff/session-log.ts';
import { isRecord } from '../../shared/is-record.ts';
import { appendPlanLine } from '../../shared/plan-link/append-plan-line.ts';
import { getPlanFile } from '../../shared/plan-link/get-plan-file.ts';
import { findSessionFile } from '../../shared/sessions/find-session-file.ts';
import { getHarnessDirectory, getSessionPath } from '../../shared/sessions/get-session-path.ts';
import { prepareMonthDirectory } from '../../shared/sessions/prepare-month-directory.ts';
import { patchFiles } from '../session/patch-files.ts';
import type { Hook } from '../session/read-hook.ts';

export function capture(hook: Hook, project: string, time: string): string | undefined {
  const { input, session, runtime, event } = hook;
  const active = join(runtime, 'memento/active.json');

  if (!existsSync(active) || readRecord(active).initial !== hook.initial) {
    return undefined;
  }

  const base = join(project, '.yapus');
  const sessions = join(base, 'sessions');
  const logs = getHarnessDirectory(project, 'codex');

  if ([base, sessions, logs].some((file) => lstatSync(file,
    { throwIfNoEntry: false })?.isSymbolicLink() === true)) {
    throw new Error('Refusing a linked log directory');
  }

  return withLock(join(runtime, 'memento'), () => {
    const known = findSessionFile(logs, session);

    if (known.kind === 'failure') {
      throw new Error(known.detail);
    }

    if (event === 'UserPromptSubmit' && typed(input)) {
      const path = known.kind === 'file' ? known.path : getSessionPath(logs, session, time);
      const owner = dirname(dirname(path));

      if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true) {
        throw new Error('Refusing a linked session file');
      }

      prepareMonthDirectory(project, 'codex', dirname(path).split('/').at(-1) ?? '');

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
        writeRecord(promptProof(runtime, time, prompt), { turn });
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
    || typeof input.tool_response !== 'string' || !input.tool_response.startsWith('Exit code: 0\n')
    || input.error !== undefined) {
    return;
  }

  const changed = new Set(input.tool_response.split('\n')
    .filter((line) => /^[AM] /.test(line)).map((line) => realPath(String(input.cwd), line.slice(2))));

  for (const file of patchFiles(call.command)) {
    const path = realPath(String(input.cwd), file.after);
    const plan = path === undefined ? undefined : getPlanFile(log.project, path);

    if (path !== undefined && plan !== undefined && !file.isDeleted && changed.has(path)
      && file.added.length > 0) {
      const stored = readFileSync(path, 'utf8');

      if (file.added.every((line) => stored.includes(line))) {
        appendPlanLine(log.path, time, plan);
      }
    }
  }
}

// The real path of an existing file, so a cwd spelled through a link still
// names the project's plan and a plan path a link leads out of names none.
function realPath(cwd: string, file: string): string | undefined {
  const path = resolve(cwd, file);

  return existsSync(path) ? realpathSync(path) : undefined;
}
