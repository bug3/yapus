import { isRecord } from '../../../../shared/is-record.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import type { BoxOption } from '../../../shared/decisions/store/decision-row-kinds.ts';

const TOOL_NAME = 'AskUserQuestion';

// A question of the box as the model asked it.
export interface BoxQuestion {
  readonly question: string;
  readonly header: string;
  readonly options: readonly BoxOption[];
  readonly multiSelect: boolean;
}

// A question the person answered: the answer as the tool returned it, a
// label, labels joined by ", " or the person's own text, and the notes the
// person typed beside it, when there are any.
export interface AnsweredQuestion {
  readonly box: BoxQuestion;
  readonly answer: string;
  readonly notes?: string;
}

export interface BoxCall {
  readonly sessionId: string;
  readonly answered: readonly AnsweredQuestion[];
}

export type ParsedBoxCall =
  | { readonly kind: 'call'; readonly call: BoxCall }
  | { readonly kind: 'no-answer' }
  | { readonly kind: 'failure'; readonly reason: string };

type Read<Value> =
  | { readonly kind: 'value'; readonly value: Value }
  | { readonly kind: 'failure'; readonly reason: string };

// What PostToolUse reports after the person answered a box: its tool_response
// holds the questions, the answers keyed by the question's text and the
// annotations, keyed the same way, whose notes are the person's free text
// (measured on Claude Code 2.1.333; the notes by the tool's schema). No
// answer: another tool, a response that is no object or holds no answers,
// as a refused box's error text, and a question the answers do not name or
// name with blank text.
export function parseBoxCall(stdinText: string): ParsedBoxCall {
  let payload: unknown;

  try {
    payload = JSON.parse(stdinText);
  } catch {
    return makeFailure('stdin is not JSON');
  }

  if (!isRecord(payload)) {
    return makeFailure('stdin is not a JSON object');
  }

  const { session_id: sessionId, tool_name: toolName, tool_response: response } = payload;

  if (toolName !== TOOL_NAME || !isRecord(response) || !isRecord(response.answers)) {
    return { kind: 'no-answer' };
  }

  if (!isSafeId(sessionId)) {
    return makeFailure('session_id is not letters, digits and hyphens');
  }

  const questions = readQuestions(response.questions);

  if (questions.kind === 'failure') {
    return questions;
  }

  const { answers, annotations } = response;
  const answered = questions.value.flatMap((box): AnsweredQuestion[] => {
    const answer = answers[box.question];

    if (typeof answer !== 'string' || answer.trim() === '') {
      return [];
    }

    const notes = readNotes(annotations, box.question);

    return [notes === undefined ? { box, answer } : { box, answer, notes }];
  });

  return answered.length === 0
    ? { kind: 'no-answer' }
    : { kind: 'call', call: { sessionId, answered } };
}

function readQuestions(value: unknown): Read<readonly BoxQuestion[]> {
  if (!Array.isArray(value)) {
    return makeFailure('tool_response.questions is not a list');
  }

  const questions = value.map((item: unknown) => readQuestion(item));
  const index = questions.indexOf(undefined);

  if (index !== -1) {
    return makeFailure(`tool_response.questions[${ String(index) }] is not a question `
      + 'with a question, a header, options of a label and a description, and multiSelect');
  }

  return { kind: 'value', value: questions.filter((question) => question !== undefined) };
}

function readQuestion(item: unknown): BoxQuestion | undefined {
  if (!isRecord(item)) {
    return undefined;
  }

  const { question, header, options, multiSelect } = item;

  if (
    typeof question !== 'string'
    || typeof header !== 'string'
    || typeof multiSelect !== 'boolean'
    || !Array.isArray(options)
    || !options.every(isOption)
  ) {
    return undefined;
  }

  return {
    question,
    header,
    options: options.map(({ label, description }) => ({ label, description })),
    multiSelect,
  };
}

function isOption(value: unknown): value is BoxOption {
  return isRecord(value)
    && typeof value.label === 'string'
    && typeof value.description === 'string';
}

// The notes typed beside the question, when the annotations hold them as
// text that is not blank.
function readNotes(annotations: unknown, question: string): string | undefined {
  if (!isRecord(annotations)) {
    return undefined;
  }

  const annotation = annotations[question];
  const notes = isRecord(annotation) ? annotation.notes : undefined;

  return typeof notes === 'string' && notes.trim() !== '' ? notes : undefined;
}

function makeFailure(reason: string): { readonly kind: 'failure'; readonly reason: string } {
  return { kind: 'failure', reason };
}
