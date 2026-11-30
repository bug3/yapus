import type { Target } from '../../../settings/get-target.ts';
import type { Outcome } from '../get-outcome.ts';
import type { Word } from '../parse-handover.ts';
import { endRun } from './end-run.ts';

export interface WordRequest {
  readonly target: Target;
  readonly projectRoot: string;
  readonly word: Word;
  // The text after the word, trimmed.
  readonly rest: string;
  // The ISO time the command runs at.
  readonly time: string;
}

// What /afk off and /afk undo print. off ends the session's active run and
// prints the head of its report; undo is not held yet.
export function getWordOutcome(request: WordRequest): Outcome {
  switch (request.word) {
    case 'off':
      return request.rest === ''
        ? getOffOutcome(request)
        : fail('/afk off takes no text; type /afk off alone');
    case 'undo':
      return fail('/afk undo is not available in this version of delegator');
  }
}

function getOffOutcome(request: WordRequest): Outcome {
  const ended = endRun(request.target, request.time);

  switch (ended.kind) {
    case 'none':
      return fail('this session has no active /afk run to end');
    case 'invalid':
      return fail(`${ ended.path } is not an afk run state; remove it, then type /afk off again`);
    case 'ended':
      return { kind: 'text', text: ended.head };
    case 'unreported':
      return fail(getUnreported(ended.runName, ended.cause));
  }
}

function getUnreported(runName: string, cause: string): string {
  return `the run ${ runName } is off, but its report cannot be written: ${ cause }`;
}

function fail(detail: string): Outcome {
  return { kind: 'failure', detail };
}
