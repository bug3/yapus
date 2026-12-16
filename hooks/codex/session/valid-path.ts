import { isAbsolute, normalize } from 'node:path';

export function validPath(path: string): boolean {
  return path !== '' && path !== '.' && path !== '..' && !path.startsWith('../')
    && !isAbsolute(path) && normalize(path) === path
    && !/(^|\/)\.git(\/|$)|[\0\r\n]/.test(path);
}
