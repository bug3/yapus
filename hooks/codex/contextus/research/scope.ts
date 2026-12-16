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

export interface Coverage extends Question {
  readonly id: string;
  readonly unresolved: boolean;
}

function key(question: Question): string {
  return question.question.normalize('NFC').trim().replaceAll(/\s+/g, ' ');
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

  const keys = probes.map((q) => JSON.stringify([key(q), [...new Set(q.paths)].sort()]));

  if (new Set(keys).size !== probes.length) {
    throw new Error('Give 3 to 12 distinct questions in their source scopes');
  }

  const id = hashText(JSON.stringify([plan, probes.map((q) => ({ ...q, question: key(q) }))]));

  return { id, plan, questions: probes };
}

export function followUps(
  answer: unknown,
  allowed: readonly string[],
  coverage?: readonly Coverage[],
): Question[] {
  if (!isRecord(answer) || !Array.isArray(answer.followUps)) {
    return [];
  }

  const seen: Question[] = [...coverage ?? []];

  return answer.followUps.flatMap((entry: unknown) => {
    if (!isRecord(entry) || entry.lane !== 'repository' || typeof entry.question !== 'string'
      || entry.question.trim() === '' || entry.question.length > 2000
      || !Array.isArray(entry.paths) || entry.paths.length === 0 || entry.paths.length > 64
      || !entry.paths.every((path: unknown) => typeof path === 'string'
        && allowed.includes(path))) {
      return [];
    }

    const question = {
      question: entry.question.trim(), paths: [...new Set(entry.paths.map(String))],
    };
    const related = coverage?.find((prior) => prior.id === entry.from);
    const isDuplicate = seen.some((prior) => key(prior) === key(question)
      && question.paths.every((path) => prior.paths.includes(path)));

    if (isDuplicate || (coverage !== undefined && (related?.unresolved !== true
      || !question.paths.every((path) => related.paths.includes(path))))) {
      return [];
    }

    seen.push(question);

    return [question];
  }).slice(0, 4);
}
