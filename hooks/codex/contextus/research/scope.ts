import { hashText } from '../../../shared/files/hash-text.ts';
import { field, type Fields } from '../../../shared/files/read-record.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { sources } from '../../orchestra/roles/sources.ts';
import { validPlan } from '../valid-plan.ts';

export interface Question {
  readonly question: string;
  readonly paths: readonly string[];
}

export interface Scope {
  readonly id: string;
  readonly plan: string;
  readonly questions: readonly Question[];
}

export function scope(cwd: string, input: Fields): Scope {
  const plan = field(input, 'plan');
  const { questions } = input;

  if (!validPlan(plan) || !Array.isArray(questions)
    || questions.length < 3 || questions.length > 12) {
    throw new Error('Name an existing YYYY-MM/topic and 3 to 12 repository questions');
  }

  const probes = questions.map((question: unknown) => {
    if (!isRecord(question) || (question.lane !== undefined && question.lane !== 'repository')) {
      throw new Error('Web lane disabled. Check repository evidence only');
    }

    const text = field(question, 'question');
    const { paths, tree } = sources(cwd, question.paths);

    if (text.length > 2000 || text.trim() === '') {
      throw new Error('Give one concise question per entry');
    }

    return { question: text, paths, tree };
  });
  const id = hashText(JSON.stringify([plan, probes]));

  return { id, plan, questions: probes };
}

export function followUps(answer: unknown, allowed: readonly string[]): Question[] {
  if (!isRecord(answer) || !Array.isArray(answer.followUps)) {
    return [];
  }

  return answer.followUps.slice(0, 4).flatMap((entry: unknown) => {
    if (!isRecord(entry) || entry.lane !== 'repository' || typeof entry.question !== 'string'
      || !Array.isArray(entry.paths) || entry.paths.length === 0
      || !entry.paths.every((path: unknown) => typeof path === 'string'
        && allowed.includes(path))) {
      return [];
    }

    return [{ question: entry.question.slice(0, 2000), paths: entry.paths.map(String) }];
  });
}
