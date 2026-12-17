import { existsSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { hashText } from '../../../shared/files/hash-text.ts';
import { readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { runGit } from '../../../shared/git/run-git.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { patchFiles } from '../../session/patch-files.ts';
import type { Hook } from '../../session/read-hook.ts';
import type { Invocation } from '../register.ts';
import { sources } from '../roles/sources.ts';
import { snapshot } from './ledger.ts';

// Attribution is optional. A missing observation never changes patch permissions.
export function observeProposal(hook: Hook): void {
  const { event, input, initial, runtime } = hook;
  const { tool_input: args, tool_response: response, tool_use_id: call } = input;

  if (input.tool_name !== 'apply_patch' || !isRecord(args) || typeof args.command !== 'string'
    || typeof input.cwd !== 'string' || !existsSync(input.cwd)
    || realpathSync(input.cwd) !== initial || typeof call !== 'string'
    || input.agent_id !== undefined) {
    return;
  }

  const { command } = args;
  const directory = join(runtime, 'orchestra');
  const path = join(directory, 'proposals', hashText(call));

  try {
    const matches = snapshot(directory).jobs.filter((job) => job.verdict === 'PROPOSAL'
      && job.state === 'completed' && job.text?.trim() === command.trim());
    const [job] = matches;

    if (job?.paths === undefined || matches.length !== 1) {
      return;
    }

    const head = runGit(['rev-parse', 'HEAD'], initial, hook.env);

    if (head.status !== 0) {
      return;
    }

    if (event === 'PreToolUse') {
      if (sources(initial, job.paths, true).tree === job.tree) {
        writeRecord(path, { id: job.id, revision: head.stdout });
      }

      return;
    }

    if (!existsSync(path) || typeof response !== 'string' || input.error !== undefined
      || !response.startsWith('Exit code: 0\n')) {
      return;
    }

    const before = readRecord(path);
    const paths = [...new Set(patchFiles(command).flatMap((file) =>
      [file.before, file.after]))].sort();
    const written = response.split('\n').filter((line) => /^[AMD] /.test(line))
      .map((line) => resolve(initial, line.slice(2)));

    if (before.id === job.id && before.revision === head.stdout && paths.length > 0
      && paths.every((file) => written.includes(join(initial, file)))) {
      writeRecord(join(directory, 'author.json'), {
        id: job.id, revision: head.stdout, paths, result: sources(initial, paths, true).tree,
      });
    }
  } catch {
    // Ambiguous, incomplete or inaccessible inputs leave the author unknown.
  }
}

// Staging changes the Git index. Keep authorship only if the same files still
// have the exact observed content on the same base revision.
export function author(
  directory: string,
  paths: readonly string[],
  request: Pick<Invocation, 'initial' | 'env'>,
): { author?: string } {
  const file = join(directory, 'author.json');

  if (!existsSync(file)) {
    return {};
  }

  const record = readRecord(file);
  const head = runGit(['rev-parse', 'HEAD'], request.initial, request.env);
  const sorted = paths.toSorted();

  if (head.status !== 0 || head.stdout !== record.revision || typeof record.id !== 'string'
    || JSON.stringify(record.paths) !== JSON.stringify(sorted)) {
    return {};
  }

  return record.result === sources(request.initial, sorted, true).tree
    ? { author: record.id } : {};
}
