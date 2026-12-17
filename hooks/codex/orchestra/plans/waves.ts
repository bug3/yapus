import { validPath } from '../../session/valid-path.ts';
import { isSafeId } from '../../../shared/is-safe-id.ts';

export interface Slice {
  readonly id: string;
  readonly files: readonly string[];
  readonly needs: readonly string[];
}

// A slice id is S and digits, at the plan and at the finisher alike, and a safe id, whose
// bound keeps the name of its receipt within a file name.
export function isSliceId(id: unknown): id is string {
  return isSafeId(id) && /^S\d+$/.test(id);
}

export function waves(slices: readonly Slice[]): string[][] {
  const ids = new Set(slices.map((slice) => slice.id));
  const done = new Set<string>();
  const groups: string[][] = [];
  const stray = slices.find((slice) => !isSliceId(slice.id));

  if (stray !== undefined) {
    throw new Error(`Slice id ${ JSON.stringify(stray.id) } is not S and a number. `
      + 'Write each slice id as S<n>, such as S1');
  }

  if (ids.size !== slices.length
    || !slices.every((slice) => slice.needs.every((need) => ids.has(need)))) {
    throw new Error('Invalid slice identity or missing dependency');
  }

  if (slices.some(({ files }) => files.length === 0 || !files.every(validPath))) {
    throw new Error('Give each slice a non-empty set of relative file paths');
  }

  while (done.size < ids.size) {
    const busy = new Set<string>();
    const group = slices.flatMap(({ id, files, needs }) => {
      if (done.has(id) || !needs.every((need) => done.has(need))
        || files.some((path) => busy.has(path))) {
        return [];
      }

      files.forEach((path) => busy.add(path));

      return [id];
    });

    if (group.length === 0) {
      throw new Error('Dependency cycle. Reconcile the plan');
    }

    groups.push(group);
    group.forEach((id) => done.add(id));
  }

  return groups;
}
