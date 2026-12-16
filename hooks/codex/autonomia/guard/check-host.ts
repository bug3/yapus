import { finishLimits } from '../../../shared/afk/finish-limits.ts';
import { validPath } from '../../orchestra/plans/waves.ts';

export interface Host {
  readonly root: string;
  readonly planMode: boolean;
  readonly billing: 'included' | 'unknown';
  readonly network: 'blocked' | 'unknown';
  readonly writes: 'bounded' | 'unknown';
  readonly children: 'supervised' | 'unknown';
  readonly paths: readonly string[];
}

export interface Finish {
  readonly id: string;
  readonly command: readonly string[];
  readonly seconds?: number;
}

export interface Handover {
  readonly hours: number;
  readonly apiSteps: number;
  readonly goal: string;
  readonly checks: readonly Finish[];
  readonly fences: readonly string[];
  readonly review: boolean;
  readonly backups: readonly string[];
}

export function checkHost(host: Host, handover: Handover, root: string): void {
  if (host.root !== root || host.planMode || host.writes !== 'bounded'
    || host.network !== 'blocked' || host.children !== 'supervised') {
    throw new Error('Cannot verify writer permissions, network and child isolation for AFK');
  }

  if (host.billing !== 'included' || handover.apiSteps !== 0) {
    throw new Error('Billing is unknown or paid steps were requested. AFK did not start');
  }

  if (host.paths.length === 0 || !host.paths.every((path) => validPath(path)
    && !path.startsWith('.yapus/') && !handover.fences.some((fence) => path === fence
      || path.startsWith(`${ fence }/`)))) {
    throw new Error('The write scope is missing or includes a protected path');
  }

  const { hours, checks } = handover;
  const times = checks.map((check) => check.seconds ?? finishLimits.defaultSeconds);

  if (!Number.isFinite(hours) || hours <= 0 || hours > 72 || !/^\d+(?:\.\d{1,2})?$/.test(String(hours))
    || handover.goal.trim() === ''
    || checks.length === 0 || checks.some((check, index) => check.command.length === 0
      || check.id !== `F${ String(index + 1) }`)
    || times.some((seconds) => !Number.isSafeInteger(seconds) || seconds <= 0
      || seconds > finishLimits.maxSeconds)
    || times.reduce((sum, seconds) => sum + seconds, 0) > finishLimits.maxTotalSeconds) {
    throw new Error('Invalid AFK goal, clock or finish checks');
  }
}

// A Codex hook does not attest the writer, its descendants or billing.
// Never infer those from permission_mode, a prompt or a requested profile.
export function observedHost(root: string): Host {
  return {
    root, planMode: false, billing: 'unknown', network: 'unknown',
    writes: 'unknown', children: 'unknown', paths: [],
  };
}
