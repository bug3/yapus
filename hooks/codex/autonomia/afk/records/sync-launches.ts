import {
  appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { withLock } from '../../../../shared/files/with-lock.ts';
import { parseLines } from '../../../../shared/handoff/session-log.ts';
import { getSettingPath } from '../../../../shared/settings/resolve-setting.ts';
import { type Job, splitByCharge } from '../../../orchestra/jobs/ledger.ts';
import type { Hook } from '../../../session/read-hook.ts';

const AGENTS = { plugin: 'orchestra', name: 'agents.jsonl' } as const;
const LAUNCHES = { plugin: 'orchestra', name: 'launches.log' } as const;
const PLAN_ROW = /^SP?\d+$/u;

// Codex charges one launch per reserved job and refunds a start that failed.
// The afk programs read the session count at start and end, and the dated
// launches at each stop and report. Project the ledger into those two inputs
// under the Codex state root. A missing or damaged ledger must not prevent a
// finish check or undo.
export function syncLaunches(hook: Hook, stateDir: string): readonly Job[] {
  const agents = getSettingPath(stateDir, AGENTS);
  const launches = getSettingPath(stateDir, LAUNCHES, hook.session);

  let ledger: ReturnType<typeof splitByCharge>;

  try {
    ledger = splitByCharge(join(hook.runtime, 'orchestra'));
  } catch {
    return [];
  }

  const { charged, refunded } = ledger;

  try {
    if (charged.length + refunded.length > 0) {
      withLock(dirname(agents), () => {
        dropJobs(agents, hook.session, refunded);
        appendJobs(agents, hook.session, charged);
        countJobs(launches, charged.length);
      });
    }
  } catch {
    // The report and ready rows use the launches already recorded.
  }

  return charged;
}

// Takes back the launch of a job recorded while its start was open, once the
// start has failed: its plan row is free again.
function dropJobs(path: string, sessionId: string, jobs: readonly Job[]): void {
  const ids = new Set<unknown>(jobs.map((job) => job.id));
  const lines = existsSync(path) ? readFileSync(path, 'utf8').split('\n') : [];
  const kept = lines.filter((line) => !parseLines(line)
    .some((row) => row.sessionId === sessionId && ids.has(row.toolUseId)));

  if (kept.length < lines.length) {
    replaceText(path, kept.join('\n'));
  }
}

function replaceText(path: string, text: string): void {
  const draft = `${ path }.${ String(process.pid) }`;

  writeFileSync(draft, text, { mode: 0o600 });
  renameSync(draft, path);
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
  } else if (count < logged) {
    replaceText(path, '+\n'.repeat(count));
  }
}
