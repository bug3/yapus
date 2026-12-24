import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { getProjectDirectory } from '../hooks-path/get-project-directory.ts';
import { getStampPath } from '../hooks-path/get-stamp-path.ts';

const SCOPES = 'scopes.json';
// Where yapus itself keeps its scopes, beside the code of its hooks.
const OWN_CATALOGS = join('hooks', 'shared', 'catalogs');

// What is asked of a subject's scope in a project; the path of its scope
// catalog is relative to the project.
export type SubjectCheck =
  | { readonly kind: 'none' }
  | { readonly kind: 'any-scope' }
  | { readonly kind: 'catalog'; readonly path: string };

// A project with a scope catalog names its scopes there. In any other one the
// commit hook takes each scope of the form, once it is installed under home; a
// home that is no absolute path, an unset HOME among them, holds no install.
export function findSubjectCheck(project: string, home: string): SubjectCheck {
  const path = [join(getProjectDirectory(), SCOPES), join(OWN_CATALOGS, SCOPES)]
    .find((candidate) => existsSync(join(project, candidate)));

  if (path !== undefined) {
    return { kind: 'catalog', path };
  }

  const isInstalled = isAbsolute(home) && existsSync(getStampPath(home));

  return { kind: isInstalled ? 'any-scope' : 'none' };
}
