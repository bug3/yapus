import { dirname, join } from 'node:path';
import { findRulesDirectory } from '../../../../shared/memory/find-rules-directory.ts';
import { getMemoryDirectory, RULES } from '../../../../shared/memory/get-memory-directory.ts';

// The memory directory beside the record directory: both lie in
// <config>/.yapus, as a project's memory lies in <project>/.yapus.
const MEMORY = 'memory';

// Where an accepted rule goes: the project's memory rules, and whether the
// project keeps its rules there, since a rule for the project alone is
// proposed only there; and the person's rules for every project, of the same
// form under the configuration directory.
export interface RulesDirectories {
  readonly project: string;
  readonly projectExists: boolean;
  readonly person: string;
}

// The rules directories of the project and of the person, the person's
// found beside the record directory <config>/.yapus/decisions, so no program
// the main agent runs reads the configuration directory from its
// environment. Asks whether the project keeps rules; writes nothing.
export function getRulesDirectories(
  recordDirectory: string,
  projectRoot: string,
): RulesDirectories {
  return {
    ...getProjectRules(projectRoot),
    person: join(dirname(recordDirectory), MEMORY, RULES),
  };
}

// The project's rules directory and whether the project keeps its rules
// there, as the memory start that lists them decides it: not where a file
// or a link stands in its place, nor where the memory directory cannot be
// searched, since the memory start then lists none of them either.
export function getProjectRules(projectRoot: string): Omit<RulesDirectories, 'person'> {
  const project = join(getMemoryDirectory(projectRoot), RULES);

  try {
    return { project, projectExists: findRulesDirectory(projectRoot) !== undefined };
  } catch {
    return { project, projectExists: false };
  }
}

// Where a proposed rule may go: for the project alone only where the project
// keeps memory rules, else for every project.
export function formatRulesOffer(rules: RulesDirectories): string {
  return rules.projectExists
    ? `for this project in ${ rules.project } or for every project in ${ rules.person }; `
      + 'say which you propose'
    : `for every project in ${ rules.person }, since this project has no ${ rules.project }`;
}

// The line that asks the main agent to propose a rule while the person is
// present.
export function getProposalLine(rules: RulesDirectories): string {
  return `Propose a rule from this to the person now, ${ formatRulesOffer(rules) }, and write `
    + 'it there when the person accepts.';
}
