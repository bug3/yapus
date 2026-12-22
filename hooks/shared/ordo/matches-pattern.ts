import { matchesGlob } from 'node:path';

// path.matchesGlob takes no dot option: a wildcard segment here admits a leading dot,
// a literal segment matches exactly, and a path that leaves the project matches nothing.
export function matchesPattern(file: string, pattern: string): boolean {
  const parts = file.split('/');

  return !parts.some((part) => part === '.' || part === '..')
    && matchesSegments(parts, pattern.split('/'));
}

function matchesSegments(parts: readonly string[], segments: readonly string[]): boolean {
  const [segment, ...rest] = segments;

  if (segment === undefined) {
    return parts.length === 0;
  }

  if (segment === '**') {
    // A trailing globstar needs one segment, as path.matchesGlob reads it.
    const first = rest.length === 0 ? 1 : 0;

    return [...parts.keys(), parts.length].filter((index) => index >= first)
      .some((index) => matchesSegments(parts.slice(index), rest));
  }

  const [part, ...others] = parts;

  // The prefix keeps the part's first character from being a leading dot to matchesGlob.
  return part !== undefined && matchesGlob(`_${ part }`, `_${ segment }`)
    && matchesSegments(others, rest);
}
