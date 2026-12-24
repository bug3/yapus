import { getExclusion } from '../../../shared/exclusion/get-exclusion.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { type Rule, selectRules } from '../../ordo/select-rules.ts';
import { subjectLine } from '../../ordo/subject-line.ts';
import { requireOwners } from '../../session/require-owners.ts';
import type { Invocation } from '../register.ts';

export function workerRules(request: Invocation, paths: readonly string[]): Rule[] {
  const directory = ruleDirectory(request);

  return directory === undefined ? [] : [
    ...selectRules(request.plugin, directory, []),
    ...selectRules(request.plugin, directory, paths),
  ];
}

// The commit subject's rule for a worker that words one, as Ordo gives it to
// the main agent; undefined where Ordo gives a worker no rules or has none.
export function workerSubjectRule(request: Invocation): string | undefined {
  const directory = ruleDirectory(request);
  const line = directory === undefined ? undefined
    : subjectLine(directory, request.env.HOME ?? '');

  return typeof line === 'string' ? line : undefined;
}

// The top of the worktree whose rules Ordo gives a worker; undefined while the
// two plugins do not both own the project or the project is excluded.
function ruleDirectory(request: Invocation): string | undefined {
  const { runtime, initial, env } = request;

  try {
    requireOwners(runtime, initial, ['orchestra', 'ordo']);
  } catch {
    // An old stamp left by a previous installation is not current participation.
    return undefined;
  }

  if (getExclusion(initial, env.HOME ?? '', env).kind !== 'included') {
    return undefined;
  }

  // The paths name files from the top of the worktree, and the rule catalog is chosen there.
  return projectIdentity(initial, env).directory;
}
