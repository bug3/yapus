import { getExclusion } from '../../../shared/exclusion/get-exclusion.ts';
import { type Rule, selectRules } from '../../ordo/select-rules.ts';
import { requireOwners } from '../../session/require-owners.ts';
import type { Invocation } from '../register.ts';

export function workerRules(request: Invocation, paths: readonly string[]): Rule[] {
  const { plugin, runtime, initial, env } = request;

  try {
    requireOwners(runtime, initial, ['orchestra', 'ordo']);
  } catch {
    // An old stamp left by a previous installation is not current participation.
    return [];
  }

  if (getExclusion(initial, env.HOME ?? '', env).kind !== 'included') {
    return [];
  }

  return [...selectRules(plugin, initial, []), ...selectRules(plugin, initial, paths)];
}
