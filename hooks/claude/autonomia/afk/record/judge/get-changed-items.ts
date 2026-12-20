import { isDeepStrictEqual } from 'node:util';
import { parseFinishList } from '../../../../shared/afk/record/read-finish-list.ts';

// What a revision of finish.json removes or changes: the ids of the items
// gone or changed in any field, and the texts of the fences whose text and
// paths no longer stand together.
export interface ChangedItems {
  readonly items: readonly string[];
  readonly fences: readonly string[];
}

// The items and fences of the previous list's text that the current one
// removes or changes, in the previous list's order. An added item or fence
// counts for nothing, since it can only make the list harder to pass.
// Undefined when either text is not a finish list, which is then not
// compared.
export function getChangedItems(previous: string, current: string): ChangedItems | undefined {
  const before = parseFinishList(previous);
  const after = parseFinishList(current);

  if (typeof before === 'string' || typeof after === 'string') {
    return undefined;
  }

  const items = before.items
    .filter((item) => !isDeepStrictEqual(after.items.find(({ id }) => id === item.id), item))
    .map(({ id }) => id);
  const fences = before.fences
    .filter((fence) => !after.fences.some(({ text, paths }) => text === fence.text
      && isDeepStrictEqual(paths, fence.paths)))
    .map(({ text }) => text);

  return { items, fences };
}
