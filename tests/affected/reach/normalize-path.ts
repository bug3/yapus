// Paths of the tree, always relative and '/'-separated. A normalized path
// has no trailing slash, unlike node's posix.normalize gives, and a join only
// joins, where node's posix.join normalizes too.

// The path without '.', empty and resolvable '..' segments, '.' for none.
export function normalizePath(path: string): string {
  if (path === '') {
    return '.';
  }

  const slashes = getInitialSlashes(path);
  const segments = path.split('/').reduce<string[]>((kept, segment) => {
    if (segment === '' || segment === '.') {
      return kept;
    }

    const canPop = segment === '..' && kept.length > 0 && kept.at(-1) !== '..';

    if (canPop) {
      return kept.slice(0, -1);
    }

    return segment === '..' && slashes > 0 && kept.length === 0 ? kept : [...kept, segment];
  }, []);

  const normalized = `${ '/'.repeat(slashes) }${ segments.join('/') }`;

  return normalized === '' ? '.' : normalized;
}

// The parts joined by '/', an absolute part starting over.
export function joinPath(first: string, ...rest: readonly string[]): string {
  return rest.reduce((joined, part) => {
    if (part.startsWith('/')) {
      return part;
    }

    const separator = joined === '' || joined.endsWith('/') ? '' : '/';

    return `${ joined }${ separator }${ part }`;
  }, first);
}

// The folder of a path without its trailing slashes, '' for a bare name.
export function getDirectory(path: string): string {
  const head = path.slice(0, path.lastIndexOf('/') + 1);

  return /^\/*$/.test(head) ? head : head.replace(/\/+$/, '');
}

export function getBaseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function getInitialSlashes(path: string): number {
  if (!path.startsWith('/')) {
    return 0;
  }

  return path.startsWith('//') && !path.startsWith('///') ? 2 : 1;
}
