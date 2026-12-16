import { isAbsolute, normalize } from 'node:path';
import { isSafeId } from '../../../shared/is-safe-id.ts';

export interface Slice {
  readonly id: string;
  readonly files: readonly string[];
  readonly needs: readonly string[];
}

export function validPath(path: string): boolean {
  return path !== '' && path !== '.' && path !== '..' && !path.startsWith('../')
    && !isAbsolute(path) && normalize(path) === path
    && !/(^|\/)\.git(\/|$)|[\0\r\n]/.test(path);
}

export function waves(slices: readonly Slice[]): string[][] {
  const ids = new Set(slices.map((slice) => slice.id));
  const done = new Set<string>();
  const groups: string[][] = [];

  if (ids.size !== slices.length || !slices.every((slice) => isSafeId(slice.id)
    && slice.needs.every((need) => ids.has(need)))) {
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
