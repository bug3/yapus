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

// The line that asks the main agent to propose a rule while the person is
// present: a rule for the project alone only where the project keeps memory
// rules, else one for every project.
export function getProposalLine(rules: RulesDirectories): string {
  const where = rules.projectExists
    ? `for this project in ${ rules.project } or for every project in ${ rules.person }; `
      + 'say which you propose'
    : `for every project in ${ rules.person }`;

  return `Propose a rule from this to the person now, ${ where }, and write it there when the `
    + 'person accepts.';
}
