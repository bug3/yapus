import { existsSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { hashText } from '../../../shared/files/hash-text.ts';
import { readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { runGit } from '../../../shared/git/run-git.ts';
import { planSignature } from '../../../shared/handoff/continue-work.ts';
import { getPlanFile } from '../../../shared/plan-link/get-plan-file.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { patchFiles } from '../../session/patch-files.ts';
import type { Hook } from '../../session/read-hook.ts';
import type { Invocation } from '../register.ts';
import { sources } from '../roles/sources.ts';
import { snapshot } from './ledger.ts';

const PATCH_PATH = /^(\*\*\* (?:(?:Add|Update|Delete) File|Move to): )(.+)$/;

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
    const root = projectIdentity(initial, hook.env).directory;
    const proposed = fromRoot(command, root, initial);
    const matches = snapshot(directory).jobs.filter((job) => job.verdict === 'PROPOSAL'
      && job.state === 'completed' && job.text?.trim() === proposed.trim());
    const [job] = matches;

    if (job?.paths === undefined || matches.length !== 1) {
      return;
    }

    const head = runGit(['rev-parse', 'HEAD'], initial, hook.env);

    if (head.status !== 0) {
      return;
    }

    if (event === 'PreToolUse') {
      if (sources(root, job.paths, true).tree === job.tree) {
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
      const files = paths.map((file) => relative(root, join(initial, file))).sort();

      writeRecord(join(directory, 'author.json'), { id: job.id, revision: head.stdout,
        paths: files, result: sources(root, files, true).tree });
    }
  } catch {
    // Ambiguous, incomplete or inaccessible inputs leave the author unknown.
  }
}

type Request = Pick<Invocation, 'initial' | 'env'> & Partial<Pick<Invocation, 'args'>>;

// A slice's staged commits can match an earlier proposal at the same HEAD.
export function author(
  directory: string,
  paths: readonly string[],
  request: Request,
): { author?: string } {
  if (typeof request.args?.slice === 'string') {
    const landed = committed(directory, paths, request);

    return landed.author === undefined ? observed(directory, paths, request) : landed;
  }

  const proposed = observed(directory, paths, request);

  return proposed.author === undefined ? committed(directory, paths, request) : proposed;
}

// Staging changes the Git index. Keep authorship only if the same files still
// have the exact observed content on the same base revision.
function observed(
  directory: string,
  paths: readonly string[],
  request: Request,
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

  const root = projectIdentity(request.initial, request.env).directory;

  return record.result === sources(root, sorted, true).tree ? { author: record.id } : {};
}

// A finisher's commits, fetched into the main repository and landed there without a
// commit, keep their author while the change holds exactly the paths they changed, each
// staged with the mode and content of their last commit. The last such job is the author.
function committed(
  directory: string,
  paths: readonly string[],
  request: Request,
): { author?: string } {
  const sorted = paths.toSorted();
  const { primary, directory: root } = projectIdentity(request.initial, request.env);
  const list = (command: readonly string[], row: RegExp) => {
    const read = runGit([...command, '--', ...sorted], root, request.env);

    // Each entry as its mode, object and path, or undefined for a failed read or an
    // entry of another form, such as an unmerged one.
    const entries = read.stdout.split('\0').filter((line) => line !== '')
      .map((line) => row.exec(line)?.slice(1).join(' '));

    return read.status !== 0 || entries.includes(undefined) ? undefined
      : entries.toSorted().join('\n');
  };

  if (sorted.length === 0) {
    return {};
  }

  const target = request.args?.slice;
  const candidates = snapshot(directory).jobs.filter(({ role, state, verdict, slice, thread }) =>
    role === 'finisher' && state === 'completed' && verdict === 'COMMITTED'
    && (target === undefined || (slice === target && thread !== undefined)));
  const plans = new Set(candidates.map((job) => job.plan));
  const name = request.args?.plan ?? (plans.size === 1 ? candidates[0]?.plan : undefined);
  const file = typeof name === 'string' ? getPlanFile(primary, join(primary, name)) : undefined;

  if (candidates.length === 0 || file?.file !== 'plan.md') {
    return {};
  }

  let digest: string | undefined;

  try {
    digest = planSignature(primary, file.plan);
  } catch {
    // A missing or unreadable plan cannot establish authorship.
    return {};
  }

  const staged = list(['ls-files', '--stage', '-z'], /^(\d{6}) ([0-9a-f]+) 0\t(.*)$/s);
  const job = candidates.findLast(({ folder, planDigest, plan }) =>
    digest !== undefined && planDigest === digest && (plan === undefined || plan === name)
    && folder?.head !== undefined && /^[0-9a-f]{40,64}$/.test(folder.head)
    && JSON.stringify(folder.paths?.toSorted()) === JSON.stringify(sorted)
    && staged !== undefined && list(['ls-tree', '-r', '-z', '--full-tree', folder.head],
      /^(\d{6}) \w+ ([0-9a-f]+)\t(.*)$/s) === staged);

  return job === undefined ? {} : { author: job.id };
}

// A worker names a patch's files from the top of the worktree, while the patch tool reads them
// from the directory the session started in; the patch the session applied, with its paths
// named from the top, is the one to match.
function fromRoot(command: string, root: string, start: string): string {
  return command.split('\n').map((line) => {
    const match = PATCH_PATH.exec(line);

    return match === null ? line
      : `${ match[1] ?? '' }${ relative(root, resolve(start, match[2] ?? '')) }`;
  }).join('\n');
}
