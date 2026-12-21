import { getBaseName } from './normalize-path.ts';

export const CODE_EXTENSIONS: readonly string[] = ['.ts', '.js', '.mjs', '.cjs'];

// A line starts at the text's start or after a '\n' and ends before a '\n'
// or at the text's end, never at a '\r'.
const CODE_BLOCK_COMMENT = /(?<=^|\n)[ \t]*\/\*[\s\S]*?\*\/[ \t]*(?=\n|$)/gu;
const CODE_LINE_COMMENT = /(?<=^|\n)[ \t]*\/\/[^\n]*(?=\n|$)/gu;
const CODE_TRAILING_COMMENT = /(?<=[;,{}()[\]])[ \t]+\/\/[^\n]*(?=\n|$)/gu;
const SHELL_COMMENT = /(?<=^|\n)[ \t]*#(?!!)[^\n]*(?=\n|$)/gu;
const GIT_HOOKS = 'hooks/git/';

// The text of a file without the comments that name a file without
// depending on it. Only a comment that starts a line or follows the end of a
// statement goes, so a '//' or '/*' inside a string stays.
export function stripComments(path: string, text: string): string {
  if (CODE_EXTENSIONS.some((extension) => path.endsWith(extension))) {
    return text
      .replace(CODE_BLOCK_COMMENT, '')
      .replace(CODE_TRAILING_COMMENT, '')
      .replace(CODE_LINE_COMMENT, '');
  }

  const isShell = path.endsWith('.sh')
    || path.startsWith(GIT_HOOKS) && !getBaseName(path).includes('.');

  return isShell ? text.replace(SHELL_COMMENT, '') : text;
}
