import type { Change } from './read-change.ts';

// Whether an answer on reviewed holds for change: the same tree, or the same diff text once it
// was staged or committed.
export function isSameChange(
  reviewed: { readonly tree: string; readonly content?: string },
  change: Change,
): boolean {
  return reviewed.tree === change.tree
    || (reviewed.content !== undefined && reviewed.content === change.content);
}
