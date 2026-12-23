import {
  DONE_OUTCOMES,
  type FinishItem,
  type ItemResult,
} from '../../../../shared/afk/finish-limits.ts';
import type { FinishCheck } from './check-finish.ts';
import { finishReasons } from './finish-reasons.ts';

const TAIL_INDENT = '    ';

// What the finish command prints: a line for each item, the last output
// lines of a command that did not pass or the reason an item is unjudged
// beneath it, and the count of items that pass or are held.
export function formatFinishCheck(check: Extract<FinishCheck, { kind: 'checked' }>): string {
  const { items } = check.results;
  const lines = items.flatMap((result) => {
    const item = check.list.items.find(({ id }) => id === result.id);

    return item === undefined ? [] : formatItem(item, result);
  });
  const done = items.filter(({ outcome }) => DONE_OUTCOMES.has(outcome)).length;

  return `${ [...lines, finishReasons.summary(done, items.length)].join('\n') }\n`;
}

function formatItem(item: FinishItem, result: ItemResult): readonly string[] {
  const { id, check } = item;
  const { item: words } = finishReasons;
  const tail = result.tail?.split('\n').map((line) => `${ TAIL_INDENT }${ line }`) ?? [];

  switch (result.outcome) {
    case 'pass':
      return [words.pass(id)];
    case 'held':
      return [words.held(id)];
    case 'asked':
      return [words.asked(id)];
    case 'guarded':
      return [words.guarded(id, result.tail ?? '')];
    case 'unjudged':
      return [words.unjudged(id), ...tail];
    case 'timeout':
      return [words.timeout(id, check.kind === 'command' ? check.limitSeconds : 0), ...tail];

    case 'fail':
      switch (check.kind) {
        case 'review':
          return [words.rework(id)];
        case 'time-used':
          return [words.timeLeft(id, result.tail ?? '')];
        case 'command':
          return [
            result.exitCode === undefined ? words.signal(id) : words.exit(id, result.exitCode),
            ...tail,
          ];
      }
  }
}
