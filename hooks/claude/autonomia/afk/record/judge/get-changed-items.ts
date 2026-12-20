import { isDeepStrictEqual } from 'node:util';
import { parseFinishList } from '../../../../shared/afk/record/read-finish-list.ts';
import type { FinishList } from '../../../../../shared/afk/finish-limits.ts';

// What a revision of finish.json removes or changes: the ids of the items
// gone or changed in any field, the texts of the fences whose text and
// paths no longer stand together, and whether the branch every review item
// and fence is judged on changed.
export interface ChangedItems {
  readonly items: readonly string[];
  readonly fences: readonly string[];
  readonly branch: boolean;
}

// The items and fences of the previous list's text that the current one
// removes or changes, in the previous list's order; a command item that
// runs at another place among the command items both lists hold counts as
// changed. An added item or fence counts for nothing, since it can only make
// the list harder to pass.
// Undefined when either text is not a finish list, which is then not
// compared.
export function getChangedItems(previous: string, current: string): ChangedItems | undefined {
  const before = parseFinishList(previous);
  const after = parseFinishList(current);

  if (typeof before === 'string' || typeof after === 'string') {
    return undefined;
  }

  const moved = getMovedCommands(before, after);
  const items = before.items
    .filter((item) => moved.has(item.id)
      || !isDeepStrictEqual(after.items.find(({ id }) => id === item.id), item))
    .map(({ id }) => id);
  const fences = before.fences
    .filter((fence) => !after.fences.some(({ text, paths }) => text === fence.text
      && isDeepStrictEqual(paths, fence.paths)))
    .map(({ text }) => text);

  return { items, fences, branch: before.branch !== after.branch };
}

// The ids of the command items both lists hold that the current list runs
// at another place among them: the items run in order in one working tree,
// so a check moved before the step it reads can pass on what an earlier run
// left there.
function getMovedCommands(before: FinishList, after: FinishList): ReadonlySet<string> {
  const toCommands = (list: FinishList): readonly string[] =>
    list.items.filter(({ check }) => check.kind === 'command').map(({ id }) => id);
  const current = toCommands(after);
  const kept = toCommands(before).filter((id) => current.includes(id));
  const order = current.filter((id) => kept.includes(id));

  return new Set(kept.filter((id, index) => order[index] !== id));
}
