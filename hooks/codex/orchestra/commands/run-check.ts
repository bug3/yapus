import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { excerpt } from '../../../shared/handoff/search-sessions.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { treeStamp } from '../../../shared/history/tree-stamp.ts';
import { roles } from '../roles/roles.ts';

export interface Evidence {
  readonly command: string;
  readonly exit: number;
  readonly duration: number;
  readonly error: string;
  readonly tree: string;
  readonly time: number;
}

// This command runs in the caller's shell with its original permissions.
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

  const { cwd, env } = caller;
  const project = projectIdentity(cwd, env);
  const before = treeStamp(project, env);
  const start = performance.now();
  const run = spawnSync(file, args, {
    cwd, env, encoding: 'utf8', timeout: roles.runner.timeout, maxBuffer: 8 * 1024 * 1024,
    killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'],
  });
  const duration = Math.round(performance.now() - start);
  const after = treeStamp(project, env);
  const isSame = before.digest === after.digest;
  const line = run.error?.message ?? (run.stderr !== '' ? run.stderr : run.stdout);
  const exit = run.status === 0 && !isSame ? 2 : run.status ?? 2;
  const evidence = {
    command: excerpt(command.join(' ')), duration, exit, tree: after.digest, time: Date.now(),
    error: !isSame ? 'The checked tree changed. Run again.' : excerpt(exit === 0 ? '' : line),
  };

  writeRecord(join(directory, 'check.json'), evidence);

  return evidence;
}
