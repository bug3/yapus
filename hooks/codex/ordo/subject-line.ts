import { join } from 'node:path';
import { parseCatalog } from '../../shared/subject/parse-catalog.ts';
import { findSubjectCheck } from '../../shared/subject/find-subject-check.ts';
import { getSubjectRule } from '../../shared/subject/get-subject-rule.ts';
import { readOptional } from './read-optional.ts';

// The line that tells an agent the commit subject's rule in the project;
// undefined when no commit hook judges it, an error when its scope catalog
// cannot be read or is none, which stops every commit.
export function subjectLine(project: string, home: string): string | Error | undefined {
  const check = findSubjectCheck(project, home);

  if (check.kind !== 'catalog') {
    return check.kind === 'none' ? undefined : getSubjectRule(undefined);
  }

  const path = join(project, check.path);
  const text = readOptional(path);

  if (typeof text !== 'string') {
    return text;
  }

  const catalog = parseCatalog(path, text, 'scope');

  return 'violation' in catalog
    ? new Error(catalog.violation) : getSubjectRule({ path: check.path, words: catalog.words });
}
