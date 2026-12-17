import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { withoutLocalGitVariables } from '../../../shared/git/run-git.ts';
import { excerpt } from '../../../shared/handoff/search-sessions.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { treeStamp } from '../../../shared/history/tree-stamp.ts';
import { roles } from '../roles/roles.ts';

export interface Evidence {
  readonly command: string;
  readonly commandDigest: string;
  readonly exit: number;
  readonly duration: number;
  readonly error: string;
  readonly tree: string;
  readonly time: number;
}

// The identity of a check command as the runner role names it: one string,
// while command holds a redacted excerpt for display.
export function commandDigest(command: string): string {
  return createHash('sha256').update(command).digest('hex');
}

// This command runs in the caller's shell with its original permissions and
// its environment without the GIT_* variables that send Git to another
// repository, index or work tree; the caller's identity and config files stay.
// The MCP server never executes an arbitrary project command.
export function runCheck(
  directory: string,
  command: readonly string[],
  caller: { cwd: string; env: NodeJS.ProcessEnv },
): Evidence {
  const [file, ...args] = command;

  if (file === undefined || file.trim() === '') {
    throw new Error('Give a named check after --');
  }

  const record = join(directory, 'check.json');
  const probe = `${ record }.probe`;

  // A sandbox that refuses the record refuses this write before the command runs, so the
  // refusal's request to run the command again never repeats a command that ran.
  writeRecord(probe, {});
  rmSync(probe, { force: true });

  const { cwd, env } = caller;
  const project = projectIdentity(cwd, env);
  const before = treeStamp(project, env);
  const start = performance.now();
  const run = spawnSync(file, args, {
    // The check reads the index and repository the tree stamp hashes.
    cwd, env: withoutLocalGitVariables(env), encoding: 'utf8', timeout: roles.runner.timeout,
    maxBuffer: 8 * 1024 * 1024, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'],
  });
  const duration = Math.round(performance.now() - start);
  const after = treeStamp(project, env);
  const isSame = before.digest === after.digest;
  const line = run.error?.message ?? (run.stderr !== '' ? run.stderr : run.stdout);
  const exit = run.status === 0 && !isSame ? 2 : run.status ?? 2;
  const text = command.join(' ');
  const evidence = {
    command: excerpt(text), commandDigest: commandDigest(text), duration, exit,
    tree: after.digest, time: Date.now(),
    error: !isSame ? 'The checked tree changed. Run again.' : excerpt(exit === 0 ? '' : line),
  };

  writeRecord(record, evidence);

  return evidence;
}
