import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, matchesGlob, relative, resolve } from 'node:path';
import { isRecord } from '../../shared/is-record.ts';
import { renderStandard } from '../../shared/ordo/render-standard.ts';
import { readRecord } from '../../shared/files/read-record.ts';

export interface Rule {
  readonly id: string;
  readonly version: string;
  readonly body: string;
}

export function isYapusSource(project: string): boolean {
  return existsSync(join(project, 'plugins/ordo/paths.json'))
    && existsSync(join(project, 'standards/PRINCIPLES.md'))
    && existsSync(join(project, 'hooks/ordo/machine/main.ts'));
}

export function selectRules(
  root: string,
  project: string,
  paths: readonly string[],
): Rule[] {
  const dir = join(root, 'standards');
  const catalog = readRecord(join(root, 'plugins/ordo/paths.json'));

  if (!isRecord(catalog.map)) {
    throw new Error('Invalid Ordo catalog');
  }

  const map = isYapusSource(project) ? {} : catalog.map;
  const files = paths.map((path) => relative(project, resolve(project, path)));

  return readdirSync(dir).filter((name) => name.endsWith('.md')).sort().flatMap((name) => {
    const text = renderStandard(readFileSync(join(dir, name), 'utf8'), { map });
    const header = /^---\npaths:\n([\s\S]*?)---\n/.exec(text);
    const body = text.slice(header?.[0].length ?? 0).trim();
    const patterns = [...(header?.[1] ?? '').matchAll(/^ {2}- "([^"]+)"$/gm)]
      .map((match) => match[1] ?? '');
    const isGeneral = name === 'PRINCIPLES.md' || patterns.includes('**');

    if (isGeneral ? paths.length !== 0
      : !files.some((file) => patterns.some((pattern) => matchesPattern(file, pattern)))) {
      return [];
    }

    const version = createHash('sha256').update(body).digest('hex');

    return [{ id: name.slice(0, -3), version, body }];
  });
}

// path.matchesGlob takes no dot option: a wildcard segment here admits a leading dot,
// a literal segment matches exactly, and a path that leaves the project matches nothing.
function matchesPattern(file: string, pattern: string): boolean {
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
