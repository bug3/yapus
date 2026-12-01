import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { getMemoryDirectory } from '../../memory/get-memory-directory.ts';

const RULES = 'rules';
// The memory directory beside the record directory: both lie in
// <config>/.yapus, as a project's memory lies in <project>/.yapus.
const MEMORY = 'memory';

// Where an accepted rule goes: the project's memory rules, and whether that
// directory exists, since a rule for the project alone is proposed only
// there; and the person's rules for every project, of the same form under
// the configuration directory.
export interface RulesDirectories {
  readonly project: string;
  readonly projectExists: boolean;
  readonly person: string;
}

// The rules directories of the project and of the person, the person's
// found beside the record directory <config>/.yapus/decisions, so no program
// the main agent runs reads the configuration directory from its
// environment. Asks whether the project's exists; writes nothing.
export function getRulesDirectories(
  recordDirectory: string,
  projectRoot: string,
): RulesDirectories {
  const project = join(getMemoryDirectory(projectRoot), RULES);

  return {
    project,
    projectExists: existsSync(project),
    person: join(dirname(recordDirectory), MEMORY, RULES),
  };
}
