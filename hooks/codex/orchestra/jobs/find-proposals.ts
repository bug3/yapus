import { existsSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { patchFiles } from '../../session/patch-files.ts';
import type { Hook } from '../../session/read-hook.ts';
import { type Job, snapshot } from './ledger.ts';

const PATCH_PATH = /^(\*\*\* (?:(?:Add|Update|Delete) File|Move to): )(.+)$/;

export interface AppliedPatch {
  readonly command: string;
  readonly call: string;
  // The top of the worktree, which a job's paths start from.
  readonly root: string;
  // The completed jobs whose proposal is this patch.
  readonly jobs: readonly Job[];
  readonly matching: readonly (readonly Job[])[];
  // The files the patch writes, removes or moves, from the same top.
  readonly writes: readonly string[];
}

// The patch the session itself applies in the directory it started in, with the jobs that
// proposed it, or undefined for any other tool call. Throws when the ledger cannot be read.
export function findProposals({ input, initial, runtime, env }: Hook): AppliedPatch | undefined {
  const { tool_input: args, tool_use_id: call } = input;

  if (input.tool_name !== 'apply_patch' || !isRecord(args) || typeof args.command !== 'string'
    || typeof input.cwd !== 'string' || !existsSync(input.cwd)
    || realpathSync(input.cwd) !== initial || typeof call !== 'string'
    || input.agent_id !== undefined) {
    return undefined;
  }

  const { command } = args;
  const root = projectIdentity(initial, env).directory;
  const proposed = rebasePatch(command, initial, root).trim();
  const proposals = snapshot(join(runtime, 'orchestra')).jobs.filter((job) =>
    job.verdict === 'PROPOSAL' && job.state === 'completed' && job.text !== undefined);
  const jobs = proposals.filter((job) => job.text?.trim() === proposed);
  const parts = new Map<string, Job[]>();

  for (const job of proposals.filter((entry) => entry.use === 'hands')) {
    for (const edit of edits(job.text ?? '')) {
      parts.set(edit, [...parts.get(edit) ?? [], job]);
    }
  }

  const matching = edits(proposed).map((edit) => parts.get(edit) ?? []);

  const writes = patchFiles(proposed).flatMap(({ before, after }) => [before, after]);

  return { command, call, root, jobs, matching, writes };
}

// A person can apply only the files they have reviewed from a multi-file Claude proposal.
export function edits(patch: string): string[] {
  return patch.replaceAll('\r\n', '\n').replaceAll('\n*** End of File\n', '\n')
    .split(/^(?=\*\*\* (?:\w+ File:|End Patch))/mu)
    .slice(1, -1);
}

// A worker names a patch's files from the top of the worktree, while the patch tool reads them
// from the directory the session started in; the patch the session applied, with its paths
// named from the top, is the one to match.
export function rebasePatch(command: string, start: string, root: string): string {
  return command.split('\n').map((line) => {
    const match = PATCH_PATH.exec(line);

    return match === null ? line
      : `${ match[1] ?? '' }${ relative(root, resolve(start, match[2] ?? '')) }`;
  }).join('\n');
}
