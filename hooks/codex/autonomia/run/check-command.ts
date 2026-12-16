import { spawn } from 'node:child_process';
import { finishLimits } from '../../../shared/afk/finish-limits.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { treeStamp } from '../../../shared/history/tree-stamp.ts';
import { location, type Target } from '../undo/location.ts';
import { point } from '../undo/point.ts';
import { loadState } from './load-state.ts';
import { transition } from './transition.ts';

// Only the controller may run a check from the verified handover. Closing
// its whole process group also stops a timer or watcher left by the command.
export async function checkCommand(
  target: Target,
  id: string,
  signal: AbortSignal,
): Promise<void> {
  const where = location(target);
  const state = loadState(where);
  const check = state.handover.checks.find((entry) => entry.id === id);

  signal.throwIfAborted();

  if (state.controller !== process.pid || !['ready', 'checking'].includes(state.phase)
    || check?.command[0] === undefined
    || Date.now() >= state.deadline) {
    throw new Error('Only an active AFK controller can run a named finish check');
  }

  point(where, state.point);

  const project = projectIdentity(where.root, target.env);
  const before = treeStamp(project, target.env);
  const max = (check.seconds ?? finishLimits.defaultSeconds) * 1000;
  const limit = Math.min(max, state.deadline - Date.now());
  const start = performance.now();
  const child = spawn(check.command[0], check.command.slice(1), {
    cwd: where.root, env: target.env, detached: true, stdio: 'ignore',
  });
  const stopped = new Promise<number>((resolve) => {
    child.once('error', () => {
      resolve(2);
    });
    child.once('close', (code) => {
      resolve(code ?? 2);
    });
  });
  const { pid } = child;
  const end = () => {
    if (pid !== undefined) {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) {
          throw error;
        }
      }
    }
  };
  const timeout = setTimeout(end, limit);

  signal.addEventListener('abort', end, { once: true });

  try {
    if (pid !== undefined) {
      transition(target, { kind: 'process', pid, running: true });
    }

    const exit = await stopped;
    const elapsed = performance.now() - start;

    end();

    if (pid !== undefined) {
      transition(target, { kind: 'process', pid, running: false });
    }

    if (signal.aborted || elapsed >= limit) {
      transition(target, { kind: signal.aborted ? 'interrupt' : 'timeout' });

      return;
    }

    transition(target, {
      kind: 'check', evidence: { id, stamp: before.digest, exit, seconds: elapsed / 1000 },
    });
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', end);
    end();
  }
}
