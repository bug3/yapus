import { getExclusion } from '../../../shared/exclusion/get-exclusion.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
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

  // The paths name files from the top of the worktree, and the rule catalog is chosen there.
  const { directory } = projectIdentity(initial, env);

  return [...selectRules(plugin, directory, []), ...selectRules(plugin, directory, paths)];
}
