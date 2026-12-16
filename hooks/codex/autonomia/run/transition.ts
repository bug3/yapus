import { finishLimits } from '../../../shared/afk/finish-limits.ts';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readRecord } from '../../../shared/files/read-record.ts';
import { withLock } from '../../../shared/files/with-lock.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { treeStamp } from '../../../shared/history/tree-stamp.ts';
import { location, type Target } from '../undo/location.ts';
import { point } from '../undo/point.ts';
import { isAlive, loadState } from './load-state.ts';
import { type Phase, type Result, saveState, type State } from './save-state.ts';

const TERMINAL = ['held', 'cancelled', 'expired', 'failed', 'lost', 'finished'] as const;

export type Signal =
  | { kind: 'off' | 'interrupt' | 'lost' | 'permission' | 'timeout' | 'unchanged' | 'question' }
  | { kind: 'process'; pid: number; running: boolean }
  | { kind: 'review'; stamp: string; verdict: 'APPROVE' | 'REWORK' }
  | { kind: 'check'; evidence: Result }
  | { kind: 'finish' }
  | { kind: 'note'; source: 'agreement' | 'plan' | 'project' | 'precedent' | 'model';
    text: string };

export function transition(target: Target, signal: Signal): State {
  const where = location(target);
  const marker = join(where.common, 'yapus-codex-afk');

  return withLock(where.directory, () => {
    const prior = loadState(where);

    if (!existsSync(marker) || readRecord(marker).id !== target.id || prior.id !== target.id) {
      throw new Error('No matching AFK owner');
    }

    if (prior.controller !== process.pid && signal.kind !== 'off' && signal.kind !== 'lost') {
      throw new Error('Only the registered controller may advance this run');
    }

    if (TERMINAL.some((phase) => phase === prior.phase) && signal.kind !== 'process') {
      throw new Error('Closed AFK run. Verify outstanding writers first');
    }

    const project = projectIdentity(where.root, target.env);
    const { digest } = treeStamp(project, target.env);
    const next = reduce(prior, signal, digest);
    const isClosed = TERMINAL.some((phase) => phase === next.phase);

    if (!isClosed || next.phase === 'finished') {
      point(where, prior.point);
    }

    saveState(where.directory, next);

    if (isClosed && !next.processes.some(isAlive)) {
      rmSync(marker);
    }

    return next;
  });
}

function reduce(prior: State, signal: Signal, stamp: string): State {
  const active = prior.processes.filter(isAlive);
  const phase = (name: Phase, note: string): State => ({
    ...prior, stamp, processes: active, phase: name, notes: [...prior.notes, note],
  });

  if (signal.kind === 'process') {
    if (!Number.isSafeInteger(signal.pid) || signal.pid <= 0
      || signal.running !== isAlive(signal.pid)) {
      throw new Error('Unverified process state');
    }

    const processes = signal.running ? [...new Set([...active, signal.pid])] : active;

    return { ...prior, processes };
  }

  if (signal.kind === 'lost' || !isAlive(prior.controller)) {
    return phase('lost', 'Controller lost. Stop writing and verify recovery.');
  }

  if (Date.now() >= prior.deadline) {
    return phase('expired', 'Time limit reached.');
  }

  switch (signal.kind) {
    case 'interrupt':
    case 'off':
      return phase('cancelled', 'Stopped by the user.');
    case 'timeout':
    case 'permission':
      return phase('failed', `Stopped on ${ signal.kind }.`);
    case 'question':
      return phase('waiting', 'Waiting for a decision only the person can make.');
    case 'unchanged':
      return phase('held', 'No progress. Check the prior failure.');
    case 'review':
      if (signal.stamp !== stamp) {
        throw new Error('Stale independent review');
      }

      return { ...prior, stamp, review: { stamp, verdict: signal.verdict } };
    case 'note':
      return phase(prior.phase, `${ signal.source } - ${ signal.text }`);

    case 'check': {
      const check = prior.handover.checks.find((entry) => entry.id === signal.evidence.id);
      const { seconds, exit } = signal.evidence;

      if (check === undefined || signal.evidence.stamp !== stamp || !Number.isSafeInteger(exit)
        || !Number.isFinite(seconds) || seconds < 0
        || seconds > (check.seconds ?? finishLimits.defaultSeconds)) {
        throw new Error('Stale, unknown or expired check');
      }

      const results = prior.results.filter((entry) => entry.id !== signal.evidence.id);

      return {
        ...prior, stamp, phase: prior.phase === 'waiting' ? 'waiting' : 'checking',
        results: [...results, signal.evidence],
      };
    }

    case 'finish': {
      const hasChecks = prior.handover.checks.every((check) => prior.results.some((proof) =>
        check.id === proof.id && proof.stamp === stamp && proof.exit === 0));
      const hasReview = !prior.handover.review
        || (prior.review?.stamp === stamp && prior.review.verdict === 'APPROVE');

      if (prior.phase === 'waiting' || !hasChecks || !hasReview || active.length > 0) {
        throw new Error('Not finished. Resolve questions, processes, checks and reviews');
      }

      return phase('finished', 'All required evidence matches the current worktree.');
    }
  }
}
