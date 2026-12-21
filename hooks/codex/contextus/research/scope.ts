import { hashText } from '../../../shared/files/hash-text.ts';
import { field, type Fields } from '../../../shared/files/read-record.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { sources } from '../../orchestra/roles/sources.ts';
import { validPlan } from '../valid-plan.ts';

export interface RepositoryQuestion {
  readonly lane?: 'repository';
  readonly question: string;
  readonly paths: readonly string[];
}

export interface WebQuestion {
  readonly lane: 'web';
  readonly question: string;
}

export type Question = RepositoryQuestion | WebQuestion;

export interface Scope {
  readonly id: string;
  readonly plan: string;
  readonly questions: readonly Question[];
}

export type Coverage = Question & {
  readonly id: string;
  readonly unresolved: boolean;
};

function key(question: Question): string {
  const text = question.question.normalize('NFC').trim();

  return question.lane === 'web' ? text : text.replaceAll(/\s+/g, ' ');
}

export function scope(cwd: string, input: Fields): Scope {
  const plan = field(input, 'plan');
  const { questions } = input;

  if (!validPlan(plan) || !Array.isArray(questions)
    || questions.length < 3 || questions.length > 12) {
    throw new Error('Name an existing YYYY-MM/topic and 3 to 12 repository or web questions');
  }

  const probes = questions.map((question: unknown) => {
    if (!isRecord(question) || (question.lane !== undefined
      && question.lane !== 'repository' && question.lane !== 'web')) {
      throw new Error('Choose the repository or web lane for each question');
    }

    const text = field(question, 'question');

    if (text.length > 2000 || text.trim() === '') {
      throw new Error('Give one concise question per entry');
    }

    if (question.lane === 'web') {
      if (question.paths !== undefined) {
        throw new Error('Omit local paths from web questions');
      }

      return { lane: 'web', question: text } as const;
    }

    const { paths, tree } = sources(cwd, question.paths);

    return { question: text, paths, tree };
  });

  const keys = probes.map((q) => JSON.stringify([
    key(q), q.lane === 'web' ? 'web' : [...new Set(q.paths)].sort(),
  ]));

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
    if (!isRecord(entry) || typeof entry.question !== 'string'
      || entry.question.trim() === '' || entry.question.length > 2000) {
      return [];
    }

    const related = coverage?.find((prior) => prior.id === entry.from);
    const question = followUp(entry, entry.question.trim(), allowed);

    if (question === undefined || (coverage !== undefined && (related?.unresolved !== true
      || !within(question, related))) || seen.some((prior) =>
      key(prior) === key(question) && within(question, prior))) {
      return [];
    }

    seen.push(question);

    return [question];
  }).slice(0, 4);
}

function within(question: Question, prior: Question): boolean {
  if (question.lane === 'web' || prior.lane === 'web') {
    return question.lane === prior.lane;
  }

  return question.paths.every((path) => prior.paths.includes(path));
}

function followUp(
  entry: Fields, question: string, allowed: readonly string[],
): Question | undefined {
  if (entry.lane === 'web' && entry.paths === undefined) {
    return { lane: 'web', question };
  }

  const { paths } = entry;

  if (entry.lane !== 'repository' || !Array.isArray(paths) || paths.length === 0
    || paths.length > 64 || !paths.every((path: unknown) => typeof path === 'string'
      && allowed.includes(path))) {
    return undefined;
  }

  return { question, paths: [...new Set(paths.map(String))] };
}
