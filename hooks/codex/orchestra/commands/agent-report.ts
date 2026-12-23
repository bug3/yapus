import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readRecord, type Fields } from '../../../shared/files/read-record.ts';
import { isPending, snapshot } from '../jobs/ledger.ts';
import { uses } from '../hybrid/uses.ts';

export function agentReport(directory: string): Fields {
  const { jobs, denied, repeats } = snapshot(directory);
  const path = join(directory, 'check.json');
  const findings = jobs.filter((job) => job.verdict === 'REWORK');

  return {
    starts: jobs.filter((job) => job.thread !== undefined || job.sent === true).length,
    hybridUses: Object.fromEntries(Object.keys(uses).flatMap((use) => {
      const calls = jobs.filter((job) => job.use === use);

      return calls.length === 0 ? [] : [[use, {
        calls: calls.length, answered: calls.filter((job) => job.state === 'completed').length,
        failed: calls.filter((job) => job.state === 'failed').length,
        cancelled: calls.filter((job) => job.state === 'cancelled').length,
        pending: calls.filter(isPending).length,
      }]];
    })),
    reservations: jobs.length,
    pending: jobs.filter(isPending).length,
    completed: jobs.filter((job) => job.state === 'completed').length,
    failed: jobs.filter((job) => job.state === 'failed').length,
    denied, repeats,
    shortened: jobs.filter((job) => job.shortened === true).length,
    rework: findings.map((job) => ({ review: job.id, author: job.author ?? 'unknown' })),
    check: existsSync(path) ? readRecord(path) : undefined,
    jobs: jobs.map((job) => ({
      id: job.id, work: job.slot?.id, role: job.role, slice: job.slice, status: job.state,
      selection: job.selection,
      ...job.use === undefined ? {} : { use: job.use, proposalFolder: job.proposalFolder },
      ...job.folder !== undefined && existsSync(job.folder.root)
        ? { folder: job.folder.root } : {},
      duration: job.updated - job.started, verdict: job.verdict, length: job.text?.length,
    })),
  };
}
