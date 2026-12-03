import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { formatRunCommand, RUN_SH } from '../../../../shared/shell/format-run-command.ts';
import { formatCode } from '../../afk/report/format-code.ts';
import { getSessionRecordPath } from '../../decisions/store/get-session-record-path.ts';
import { readSessionRecord } from '../../decisions/store/read-session-record.ts';
import { readMode } from '../../settings/read-mode.ts';
import { readPointKinds } from '../read-point-kinds.ts';

export interface StartTarget {
  readonly dataDir: string;
  readonly sessionId: string;
  // The absolute directory the session was opened in, which the check reads.
  readonly projectRoot: string;
}

export type StartText =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

// The procedure with its placeholders, beside this module.
export const PROCEDURE_PATH = join(import.meta.dirname, 'procedure.md');

const CHECK = 'claude/delegator/discussion/check';
const RECORD = 'claude/delegator/decisions/record';
const PLACEHOLDER = /\{[a-z-]+\}/gu;
// The line terminators formatCode turns into a space.
const LINE_BREAK = /[\n\v\f\r\u0085\u2028\u2029]/u;
const NOT_RECORDED = 'The person\'s ok cannot be recorded; the check passes with the ok not '
  + 'checked, and you tell the person so.';
const MODE_OFF = 'delegator is off in this session: a line the person types while it is off is '
  + 'not logged, and `decide` cannot quote it. Ask the person to type `/delegator:switch on` '
  + 'before their ok.';

// The procedure of discussing a work for this session: the record's directory
// that the decision record's session start wrote for it, in the decide line
// and the check line, or why the ok cannot be recorded; the check line ends
// in <topic> for the main agent to replace; one line per point kind. A path
// with a line break, which a code span would print as another path, damaged
// point kinds or a procedure that cannot be read are a failure. Reads the
// session's files, the point kinds and the procedure; writes nothing.
export function getStartText(target: StartTarget): StartText {
  const { dataDir, projectRoot } = target;
  const broken = [
    { name: 'the plugin directory', directory: RUN_SH },
    { name: 'the data dir', directory: dataDir },
    { name: 'the project directory', directory: projectRoot },
  ].find(({ directory }) => LINE_BREAK.test(directory));

  if (broken !== undefined) {
    return { kind: 'failure', detail: `${ broken.name } holds a line break` };
  }

  const kinds = readPointKinds();

  if (kinds.kind === 'failure') {
    return kinds;
  }

  const template = readTemplate(PROCEDURE_PATH);

  if (template.kind === 'failure') {
    return template;
  }

  const record = getOkRecording(target);
  const check = formatRunCommand(CHECK, [projectRoot, record.directory ?? '']);
  const values: ReadonlyMap<string, string> = new Map([
    ['{record}', record.text],
    ['{check}', formatCode(`${ check } <topic>`)],
    ['{kinds}', kinds.kinds.map(({ id, text }) => `- ${ id }: ${ text }`).join('\n')],
  ]);

  // One pass, so a path that holds a placeholder's name is left as it is.
  const text = template.text
    .replace(PLACEHOLDER, (placeholder) => values.get(placeholder) ?? placeholder);

  return { kind: 'text', text };
}

interface OkRecording {
  // The record's directory, or undefined when it cannot be reached.
  readonly directory: string | undefined;
  readonly text: string;
}

// How the main agent records the person's ok, or why it cannot: no session
// file, a file that cannot be read, or a directory with a line break.
function getOkRecording(target: StartTarget): OkRecording {
  const { dataDir, sessionId } = target;
  const path = getSessionRecordPath(dataDir, sessionId);
  const found = readSessionRecord(dataDir, sessionId);

  switch (found.kind) {
    case 'missing':
      return { directory: undefined, text: formatMissing(path) };
    case 'failure':
      return { directory: undefined, text: formatUnreadable(path, found.detail) };
    case 'directory':
      return LINE_BREAK.test(found.directory)
        ? {
          directory: undefined,
          text: formatUnreadable(path, `${ path } names a directory with a line break`),
        }
        : { directory: found.directory, text: formatDecide(target, found.directory) };
  }
}

// The causes are examples: a missing file does not tell which one left it out.
function formatMissing(path: string): string {
  return `This session has no decision record directory: ${ formatCode(path) } does not `
    + 'exist. The decision record\'s session start writes it; it is missing when, for '
    + 'example, the configuration directory is not set or not absolute, the session started '
    + 'before delegator 0.34.0, or the session start failed before or during its write, and '
    + `nothing here tells which. ${ NOT_RECORDED }`;
}

function formatUnreadable(path: string, detail: string): string {
  return `The decision record's directory cannot be read from ${ formatCode(path) }: ${
    detail }. ${ NOT_RECORDED }`;
}

// The decide line, after the mode-off warning in a session switched off,
// whose typed lines decide cannot quote.
function formatDecide(target: StartTarget, recordDirectory: string): string {
  const { dataDir, sessionId, projectRoot } = target;
  const decide = formatRunCommand(RECORD, [recordDirectory, dataDir, sessionId, projectRoot]);
  const line = `Record the ok with ${
    formatCode(`${ decide } decide --question <q> --choice <c> --quote <line>`) }, the quote `
    + 'copied from the person\'s line as typed.';
  const mode = readMode(dataDir, sessionId);

  return mode.kind === 'value' && mode.value === 'off' ? `${ MODE_OFF }\n\n${ line }` : line;
}

type Template =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

function readTemplate(path: string): Template {
  try {
    return { kind: 'text', text: readFileSync(path, 'utf8').trimEnd() };
  } catch (error) {
    return { kind: 'failure', detail: `cannot read ${ path }: ${ getFirstLine(error) }` };
  }
}
