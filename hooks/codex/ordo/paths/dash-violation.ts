import { getCodePointName } from '../../../shared/get-code-point-name.ts';
import { getDashLines } from '../../../shared/ordo/get-dash-lines.ts';
import { isMarkdown } from '../../../shared/ordo/is-markdown.ts';
import { isResearchFile } from '../../../shared/ordo/is-research-file.ts';
import type { PatchFile } from '../../session/patch-files.ts';

export function dashViolation(files: readonly PatchFile[]): string | undefined {
  const violations = files.flatMap(({ after, added }) => {
    if (!isMarkdown(after) || isResearchFile(after)) {
      return [];
    }

    return getDashLines(added.join('\n')).map(({ line, dashes }) =>
      `${ after } addition ${ String(line) } has ${ dashes.map(getCodePointName).join(', ') }`);
  });

  return violations.length > 0
    ? `${ violations.slice(0, 10).join('\n') }. Use an ASCII hyphen in Markdown.`
    : undefined;
}
