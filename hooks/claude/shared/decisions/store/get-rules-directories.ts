import { dirname, join } from 'node:path';
import { findRulesDirectory } from '../../../../shared/memory/find-rules-directory.ts';
import { getMemoryDirectory, RULES } from '../../../../shared/memory/get-memory-directory.ts';

// Where a lesson's rule goes: the project's memory rules, and whether the
// project keeps its rules there; and the person's rules for every project,
// beside the person's decision record.
export interface RulesDirectories {
  readonly project: string;
  readonly projectExists: boolean;
  readonly person: string;
}

// The rules directories of the project and of the person, the person's
// found beside the record directory ~/.yapus/user-data/decisions, so no program
// the main agent runs reads the configuration directory from its
// environment. Asks whether the project keeps rules; writes nothing.
export function getRulesDirectories(
  recordDirectory: string,
  projectRoot: string,
): RulesDirectories {
  return {
    ...getProjectRules(projectRoot),
    person: join(dirname(recordDirectory), RULES),
  };
}

// The project's rules directory and whether the project keeps its rules
// there, as the memory start that lists them decides it: not where a file
// or a link stands in its place, nor where the memory directory cannot be
// searched, since the memory start then lists none of them either.
export function getProjectRules(
  projectRoot: string,
): Omit<RulesDirectories, 'person'> {
  const project = join(getMemoryDirectory(projectRoot), RULES);

  try {
    return { project, projectExists: findRulesDirectory(projectRoot) !== undefined };
  } catch {
    return { project, projectExists: false };
  }
}
