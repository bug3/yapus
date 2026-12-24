import { join } from 'node:path';
import { getExclusion } from '../../../shared/exclusion/get-exclusion.ts';
import { readCatalog } from '../../../shared/read-catalog.ts';
import { findSubjectCheck } from '../../../shared/subject/find-subject-check.ts';
import { getSubjectRule } from '../../../shared/subject/get-subject-rule.ts';

// The line an agent should see before it writes a commit subject in the
// project: the rule, the shared reader's violation when the project's scope
// catalog is invalid, or undefined when no project directory is known, the
// project is on the ordo exclusion list under home or no commit hook judges it.
export async function readSubjectRule(
  projectDir: string,
  home: string,
  env: NodeJS.ProcessEnv,
): Promise<string | undefined> {
  if (projectDir === '' || getExclusion(projectDir, home, env).kind === 'excluded') {
    return undefined;
  }

  const check = findSubjectCheck(projectDir, home);

  if (check.kind !== 'catalog') {
    return check.kind === 'none' ? undefined : getSubjectRule(undefined);
  }

  const catalog = await readCatalog(join(projectDir, check.path), 'scope');

  return 'violation' in catalog
    ? catalog.violation : getSubjectRule({ path: check.path, words: catalog.words });
}
