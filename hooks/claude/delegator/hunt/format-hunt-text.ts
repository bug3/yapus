import { join } from 'node:path';
import { formatRunCommand, RUN_SH } from '../../../shared/shell/format-run-command.ts';
import { formatCode, LINE_BREAK } from '../../shared/afk/report/format-code.ts';
import { readTemplate } from '../../shared/read-template.ts';

export interface HuntTarget {
  readonly dataDir: string;
  readonly sessionId: string;
  // The absolute directory the session was opened in, which the count reads.
  readonly projectRoot: string;
}

export type HuntText =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

// The session text with its placeholder, beside this module.
export const HUNT_TEXT_PATH = join(import.meta.dirname, 'hunt.md');

export const NOT_GIVEN = 'the bug hunt\'s session text is not given; the person fixes that and '
  + 'runs /orchestra:bug-hunt on';

const COUNT = 'claude/delegator/hunt/count';
const PLACEHOLDER = '{command}';

// The bug hunt's session text with the count command of this session in
// place of its placeholder: the runner, the program, the data dir, the
// session id and the project, each quoted for the shell, the tip left for
// the main agent to add. A path with a line break, which a code span would
// print as another path, or a text that cannot be read is a failure.
export function formatHuntText(target: HuntTarget): HuntText {
  const { dataDir, sessionId, projectRoot } = target;
  const broken = [
    { name: 'the plugin directory', directory: RUN_SH },
    { name: 'the data dir', directory: dataDir },
    { name: 'the project directory', directory: projectRoot },
  ].find(({ directory }) => LINE_BREAK.test(directory));

  if (broken !== undefined) {
    return { kind: 'failure', detail: `${ broken.name } holds a line break; ${ NOT_GIVEN }` };
  }

  const template = readTemplate(HUNT_TEXT_PATH);

  if (template.kind === 'failure') {
    return { kind: 'failure', detail: `${ template.detail }; ${ NOT_GIVEN }` };
  }

  const command = formatCode(formatRunCommand(COUNT, [dataDir, sessionId, projectRoot]));

  // A function, so a $ in a path is not read as a replacement pattern.
  return { kind: 'text', text: template.text.replaceAll(PLACEHOLDER, () => command) };
}
