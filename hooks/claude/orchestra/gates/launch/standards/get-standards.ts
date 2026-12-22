import { matchesPattern } from '../../../../../shared/ordo/matches-pattern.ts';
import { toAgentType } from '../../../../shared/to-agent-type.ts';
import { getFileType } from './get-file-type.ts';
import { getTaskFiles, type Task } from './get-task-files.ts';
import { readRules, type RuleHomes } from './read-rules.ts';

// The agents that change files and start without the rules of those files.
const WRITERS: readonly string[] = [toAgentType('builder'), toAgentType('finisher')];
const HEADING = '## Standards\n\nThe rules that cover the files this task names.';
const SEPARATOR = '\n\n';

// The text that gives a builder or a finisher the rules whose paths cover the
// files its task names (getTaskFiles), each body once, or undefined for another
// agent, a task that names no file or files no rule covers. Throws when the
// rules cannot be read.
export function getStandards(
  task: Omit<Task, 'fileTypes'>,
  homes: RuleHomes,
): string | undefined {
  if (!WRITERS.includes(task.agentType)) {
    return undefined;
  }

  const rules = readRules(homes);
  // The types the rules name: a file of another type is covered by its folder
  // or by a rule for every file alone.
  const fileTypes = new Set(rules.flatMap(({ patterns }) => patterns)
    .map(getFileType).filter((type) => type !== undefined));
  const files = getTaskFiles({ ...task, fileTypes });
  const covering = rules.filter(({ patterns }) => (
    patterns.some((pattern) => files.some((file) => matchesPattern(file, pattern)))
  ));
  const sections = covering
    .filter(({ body }, index) => covering.findIndex((rule) => rule.body === body) === index)
    .map(({ fileName, body }) => `### ${ fileName }${ SEPARATOR }${ body }`);

  return sections.length === 0 ? undefined : [HEADING, ...sections].join(SEPARATOR);
}
