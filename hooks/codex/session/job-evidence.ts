import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readRecord } from '../../shared/files/read-record.ts';
import { isRecord } from '../../shared/is-record.ts';
import { readLimit } from '../../shared/settings/read-limit.ts';
import { codexStateRoot } from '../../shared/store/layout/machine-store.ts';

interface History {
  readonly remaining?: number;
  readonly evidence?: { readonly command: string; readonly exit: number; readonly tree: string };
}

export function pastDeadline(job: {
  readonly route?: unknown; readonly deadline?: unknown; readonly state?: unknown;
}, now: number): boolean {
  return job.route === 'native' && typeof job.deadline === 'number' && job.deadline <= now
    && (job.state === 'reserved' || job.state === 'running' || job.state === 'unknown');
}

export function jobEvidence(runtime: string, env: NodeJS.ProcessEnv, session: string): History {
  const directory = join(runtime, 'orchestra');
  const stamp = join(directory, 'active.json');
  const ledger = join(directory, 'jobs.json');
  const check = join(directory, 'check.json');

  const saved = existsSync(ledger) ? readRecord(ledger) : { format: 1, jobs: [] };

  const now = Date.now();

  if (saved.format !== 1 || !Array.isArray(saved.jobs)
    || saved.jobs.some((job: unknown) => !isRecord(job)
      || (!pastDeadline(job, now) && !['completed', 'failed', 'cancelled']
        .includes(String(job.state))))) {
    throw new Error('Reconcile the launch budget and all pending workers before handing off');
  }

  if (!existsSync(stamp) || readRecord(stamp).format !== 1) {
    return {};
  }

  const limit = readLimit(codexStateRoot(env), session);

  if (limit.kind !== 'value') {
    throw new Error('Reconcile the launch budget before handing off');
  }

  const remaining = Math.max(0, limit.value - saved.jobs.length);

  if (existsSync(check)) {
    const { command, exit, tree } = readRecord(check);

    if (typeof command === 'string' && typeof exit === 'number' && typeof tree === 'string') {
      return { remaining, evidence: { command, exit, tree } };
    }
  }

  return { remaining };
}
