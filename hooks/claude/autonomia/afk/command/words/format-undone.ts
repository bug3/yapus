import { formatCode } from '../../../../shared/afk/report/format-code.ts';
import type { UndoOutcome } from '../../undo/undo-run.ts';

type Undone = Extract<UndoOutcome, { kind: 'undone' }>;

// What /afk undo prints once the run in the named run directory is undone:
// the state the repository is back in, the work tree it restored when that is
// not the directory the run directory lies under, the ref the replaced state
// is kept under and the undo that brings it back, the files put back or
// removed again, those not put back with the reason for each, the other work
// trees it detached with the branch each was on, and the state found when a
// stopped undo was finished.
export function formatUndone(name: string, undone: Undone, workTree?: string): string {
  const back = undone.to === 'handover'
    ? 'back at the handover'
    : 'back at the state the last undo replaced';
  const files = undone.restored.map((path) => `  - ${ formatCode(path) }`);

  return [
    `afk undo of ${ formatCode(name) }: ${ back }.`,
    ...(workTree === undefined ? [] : [`- Work tree: ${ formatCode(workTree) }.`]),
    `- The state it replaced: ${ formatCode(undone.end) }; `
      + `${ formatCode(`/afk undo ${ name }`) } brings it back.`,
    `- Files put back or removed again: ${ String(files.length) }.`,
    ...files,
    ...(undone.skipped.length === 0
      ? []
      : [`- Files not put back: ${ String(undone.skipped.length) }.`]),
    ...undone.skipped.map(({ original, reason }) => `  - ${ formatCode(original) }: ${ reason }.`),
    ...(undone.detached.length === 0
      ? []
      : ['- Other work trees detached at their commit, since the undo moved or deleted '
        + `their branch: ${ String(undone.detached.length) }.`]),
    ...undone.detached.map(({ path, branch }) =>
      `  - ${ formatCode(path) }: off ${ formatCode(branch) }.`),
    ...(undone.resumed === undefined
      ? []
      : ['- An undo that had stopped is finished; the state it found: '
        + `${ formatCode(undone.resumed) }.`]),
  ].map((line) => `${ line }\n`).join('');
}
