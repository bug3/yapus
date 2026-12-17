import { isAbsolute, normalize } from 'node:path';

export function validPath(path: string): boolean {
  // A file system that folds case reaches `.git` through `.GIT` too.
  return path !== '' && path !== '.' && path !== '..' && !path.startsWith('../')
    && !isAbsolute(path) && normalize(path) === path
    && !/(^|\/)\.git(\/|$)|[\0\r\n]/i.test(path);
}
