import { isAbsolute, join } from 'node:path';
import { isSafeId } from '../../is-safe-id.ts';

// The durable project store is independent of which decision archive is active.
export function machineStore(home: string): string {
  if (!isAbsolute(home)) {
    throw new Error('Project history requires an absolute home');
  }

  return join(home, '.yapus');
}

export function machineRoot(home: string, config?: string): string {
  return join(config ?? home, '.yapus');
}

export function settingsRoot(home: string): string {
  return join(machineRoot(home), 'state', 'yapus');
}

export function runtimePath(home: string, session: string): string {
  if (!isAbsolute(home) || !isSafeId(session)) {
    throw new Error('Invalid home or session id');
  }

  return join(home, '.yapus', 'runtime', 'codex', session);
}

// A harness that keeps state in the machine store.
export type Harness = 'claude' | 'codex';

// The keys a harness's state and runtime are laid out by: the harness, the
// profile of getProfileKey and the installation's origin.
export interface StateKeys {
  readonly harness: Harness;
  readonly profile: string;
  readonly origin: string;
}

// What a person keeps: the one folder of the machine store to back up.
export function userData(home: string): string {
  return join(machineStore(home), 'user-data');
}

// The decision record of both harnesses, one <YYYY-MM>.jsonl a month.
export function decisionsDirectory(home: string): string {
  return join(userData(home), 'decisions');
}

// The person's own rules, one <name>.md each.
export function personRulesDirectory(home: string): string {
  return join(userData(home), 'rules');
}

// The records of one project, by its project id.
export function projectDirectory(home: string, projectId: string): string {
  return join(userData(home), 'projects', projectId);
}

// The settings and records of one installation: global/<plugin>/<file> and
// sessions/<session>/<plugin>/<file> lie below it.
export function stateRoot(home: string, keys: StateKeys): string {
  return join(userData(home), 'state', keys.harness, keys.profile, keys.origin);
}

// What a session may lose: <session>/<plugin>/... lies below it.
export function runtimeRoot(home: string, keys: StateKeys): string {
  return join(machineStore(home), 'runtime', keys.harness, keys.profile, keys.origin);
}

// The Codex marketplace: current, next and previous lie below it.
export function marketDirectory(home: string): string {
  return join(machineStore(home), 'marketplaces', 'codex');
}

// Ordo's hooks, version and exclusion list, shared by both harnesses.
export function ordoDirectory(home: string): string {
  return join(machineStore(home), 'ordo');
}
