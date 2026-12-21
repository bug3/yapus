import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { withLock } from '../../../../shared/files/with-lock.ts';
import { parseLines } from '../../../../shared/handoff/session-log.ts';
import { getSettingPath } from '../../../../shared/settings/resolve-setting.ts';
import { chargedJobs, type Job } from '../../../orchestra/jobs/ledger.ts';
import type { Hook } from '../../../session/read-hook.ts';

const AGENTS = { plugin: 'orchestra', name: 'agents.jsonl' } as const;
const LAUNCHES = { plugin: 'orchestra', name: 'launches.log' } as const;
const PLAN_ROW = /^SP?\d+$/u;

// Codex charges one launch per reserved job and refunds a start that failed.
// The afk programs read the session count at start and end, and the dated
// launches at each stop and report. Project the ledger into those two inputs
// under the Codex state root. A missing or damaged ledger must not prevent a
// finish check or undo.
export function syncLaunches(hook: Hook, stateDir: string): void {
  const agents = getSettingPath(stateDir, AGENTS);
  const launches = getSettingPath(stateDir, LAUNCHES, hook.session);

  try {
    const jobs = chargedJobs(join(hook.runtime, 'orchestra'));

    if (jobs.length > 0) {
      withLock(dirname(agents), () => {
        appendJobs(agents, hook.session, jobs);
        countJobs(launches, jobs.length);
      });
    }
  } catch {
    // The report and ready rows use the launches already recorded.
  }
}

function appendJobs(path: string, sessionId: string, jobs: readonly Job[]): void {
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const recorded = new Set(parseLines(text)
    .filter((row) => row.sessionId === sessionId && row.hook === 'launch')
    .map((row) => row.toolUseId));
  const lines = jobs.filter((job) => !recorded.has(job.id)).map((job) => {
    const tag = typeof job.slice === 'string' && PLAN_ROW.test(job.slice) ? job.slice : '';

    return JSON.stringify({
      hook: 'launch', sessionId, toolUseId: job.id, time: new Date(job.started).toISOString(),
      subject: `orchestra:${ job.role }`, allowed: true, reason: '',
      description: `[codex] ${ tag }`,
    });
  });

  if (lines.length > 0) {
    const separator = text === '' || text.endsWith('\n') ? '' : '\n';

    appendFileSync(path, `${ separator }${ lines.join('\n') }\n`, { mode: 0o600 });
  }
}

function countJobs(path: string, count: number): void {
  const logged = existsSync(path) ? readFileSync(path, 'utf8').split('\n').length - 1 : 0;

  if (count > logged) {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, '+\n'.repeat(count - logged), { mode: 0o600 });
  }
}
