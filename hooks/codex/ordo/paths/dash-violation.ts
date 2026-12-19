import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { getCodePointName } from '../../../shared/get-code-point-name.ts';
import { getDashLines } from '../../../shared/ordo/get-dash-lines.ts';
import { isMarkdown } from '../../../shared/ordo/is-markdown.ts';
import { isResearchFile } from '../../../shared/ordo/is-research-file.ts';
import type { PatchFile } from '../../session/patch-files.ts';

// A path of the patch is read against cwd, the hook's working directory, and
// through the real path of its nearest existing directory, as projectRoot,
// the directory the session was opened in, is a real path.
export function dashViolation(
  files: readonly PatchFile[],
  projectRoot: string,
  cwd: string,
): string | undefined {
  const violations = files.flatMap(({ after, added }) => {
    if (!isMarkdown(after) || isResearchFile(readPath(cwd, after), projectRoot)) {
      return [];
    }

    return getDashLines(added.join('\n')).map(({ line, dashes }) =>
      `${ after } addition ${ String(line) } has ${ dashes.map(getCodePointName).join(', ') }`);
  });

  return violations.length > 0
    ? `${ violations.slice(0, 10).join('\n') }. Use an ASCII hyphen in Markdown.`
    : undefined;
}

function readPath(cwd: string, file: string): string {
  const path = resolve(cwd, file);
  const directory = existingDirectory(dirname(path));

  return join(realpathSync(directory), relative(directory, path));
}

function existingDirectory(path: string): string {
  const isDirectory = existsSync(path) && statSync(path).isDirectory();

  return isDirectory || path === dirname(path) ? path : existingDirectory(dirname(path));
}
