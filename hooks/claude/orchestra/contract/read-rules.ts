import { isRecord } from '../../../shared/is-record.ts';
import { readSubjectRule } from '../../shared/subject/read-subject-rule.ts';
import { toAgentType } from '../../shared/to-agent-type.ts';

// The agents that word commit subjects: the finisher commits, and takes the
// subjects that the plan names.
const SUBJECT_WRITERS: readonly unknown[] = [
  toAgentType('finisher'), toAgentType('plan-writer'),
];

interface Place {
  readonly projectDir: string;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
}

// The rules the subagent of a SubagentStart input gets beside the contract:
// the commit subject's for an agent that words one. An input or a rule that
// cannot be read gives none, so that the contract reaches the subagent anyway.
export async function readRules(stdinText: string, place: Place): Promise<string[]> {
  try {
    const input: unknown = JSON.parse(stdinText);

    if (!isRecord(input) || !SUBJECT_WRITERS.includes(input.agent_type)) {
      return [];
    }

    const rule = await readSubjectRule(place.projectDir, place.home, place.env);

    return rule === undefined ? [] : [rule];
  } catch {
    return [];
  }
}
