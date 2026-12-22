import { join } from 'node:path';
import { RUN_FILES } from '../../../../shared/afk/get-run-directory.ts';
import { type Fields, readRecord } from '../../../../shared/files/read-record.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import type { Hook } from '../../../session/read-hook.ts';
import { programEnv } from '../afk-places.ts';
import { runProgram } from '../run-program.ts';

const DIRECTION
  = /^- Direction review (D\d+), asked for .*: launch orchestra:diff-reviewer .*$/gmu;
const UNJUDGED = /\n(F[1-9]\d*) unjudged: [^\n]*/gu;
const ITEM_ID = /^F[1-9]\d*$/u;
const QUESTION = 'Which command can check the review items, or what should remain for you?';
const CAUSE = 'No hook on Codex records a verdict for a review item';
const ASK_LIMIT_MS = 10000;

// Keep the check and its notice. The imported Stop has already written
// any direction judge row. Only a finish review needs an ask to keep the
// next stop from requesting the same unavailable judge forever.
export function skipJudges(
  answer: Fields,
  hook: Hook,
  { stateDir, runDirectory }: { readonly stateDir: string; readonly runDirectory: string },
): Fields {
  if (typeof answer.reason !== 'string') {
    return answer;
  }

  const reason = answer.reason.replace(DIRECTION, '- Direction review $1 skipped on Codex.');
  const ids = reason.search(UNJUDGED) < 0 ? [] : unjudgedItems(runDirectory);

  if (ids.length === 0) {
    return { ...answer, reason };
  }

  const ask = runProgram('record', [
    stateDir, hook.session, 'ask', ...ids, '--question', QUESTION, '--reason', CAUSE,
  ], { stdin: '', env: programEnv(hook.env, hook.initial), limitMs: ASK_LIMIT_MS });

  if (ask.kind !== 'exited' || ask.status !== 0) {
    return {
      systemMessage: `The afk run could not record the question on ${ ids.join(', ') }. `
        + 'Check the run record and resume the run.',
    };
  }

  return {
    ...answer,
    reason: reason.replace(UNJUDGED, (line: string, id: string) => ids.includes(id)
      ? `\n${ id } unjudged: ${ CAUSE }. Asked: ${ QUESTION }` : line),
  };
}

// A command's output can also contain the words of a review request.
// Only the results written by the check can make an item wait.
function unjudgedItems(runDirectory: string): string[] {
  const { items } = readRecord(join(runDirectory, RUN_FILES.results));

  return Array.isArray(items) ? items.flatMap((entry: unknown) => (
    isRecord(entry) && entry.outcome === 'unjudged'
      && typeof entry.id === 'string' && ITEM_ID.test(entry.id) ? [entry.id] : []
  )) : [];
}
