import { join } from 'node:path';
import { formatRunCommand, RUN_SH } from '../../../../shared/shell/format-run-command.ts';
import { formatCode, LINE_BREAK } from '../../../shared/afk/report/format-code.ts';
import { getHybridLines } from '../../../shared/hybrid/get-hybrid-lines.ts';
import { getSessionRecordPath } from '../../../shared/decisions/store/get-session-record-path.ts';
import { readSessionRecord } from '../../decisions/store/read-session-record.ts';
import { PLACEHOLDER, readTemplate } from '../../../shared/read-template.ts';
import { readMode } from '../../../../shared/settings/read-mode.ts';
import { readPointKinds } from '../../../../shared/discussion/read-point-kinds.ts';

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

const CHECK = 'claude/contextus/discussion/check';
const RECORD = 'claude/memento/decisions/record';
const NOT_RECORDED = 'The person\'s ok cannot be recorded; the check passes with the ok not '
  + 'checked, and you tell the person so.';
const TYPED_OK = '; for an ok the person typed, put `--quote <line>` in place of '
  + '`--answer <label>`, the line copied as typed';

// The procedure of discussing a work for this session: the record's directory
// that the decision record's session start wrote for it, in the agree line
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

  const hybrid = getHybridLines(target, 'discussion');
  const record = getOkRecording(target);
  const check = formatRunCommand(CHECK, [projectRoot, record.directory ?? '']);
  const values: ReadonlyMap<string, string> = new Map([
    ['{hybrid}', hybrid === '' ? '' : ` ${ hybrid }`],
    ['{record}', record.text],
    ['{check}', formatCode(`${ check } <topic>`)],
    ['{kinds}', kinds.kinds.map(({ id, text }) => `- ${ id }: ${ text }`).join('\n')],
  ]);

  // One pass, so a path that holds a placeholder's name is left as it is.
  const text = template.text.trimEnd()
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
          text: formatUnreadable(path, 'the file names a directory with a line break'),
        }
        : { directory: found.directory, text: formatAgree(target, found.directory) };
  }
}

// The causes are examples: a missing file does not tell which one left it out.
function formatMissing(path: string): string {
  return `This session has no decision record directory: ${ formatCode(path) } does not `
    + 'exist. The decision record\'s session start writes it; it is missing when, for '
    + 'example, the configuration directory is not set or not absolute, the session was started '
    + 'by an older version, or the session start failed before or during its write, and '
    + `nothing here tells which. ${ NOT_RECORDED }`;
}

function formatUnreadable(path: string, detail: string): string {
  return `The decision record's directory cannot be read from ${ formatCode(path) }: ${
    detail }. ${ NOT_RECORDED }`;
}

// The agree line, for an ok picked in the box and, in a session switched on,
// for one the person typed: a session switched off logs no typed line for
// agree to quote, while its box answers are recorded.
function formatAgree(target: StartTarget, recordDirectory: string): string {
  const { dataDir, sessionId, projectRoot } = target;
  const record = formatRunCommand(RECORD, [recordDirectory, dataDir, sessionId, projectRoot]);
  const mode = readMode(dataDir, sessionId);
  const typed = mode.kind === 'value' && mode.value === 'off' ? '' : TYPED_OK;

  return `Ask for the ok in a call of its own and record it with ${
    formatCode(`${ record } agree --choice <c> --answer <label>`) }, the label copied as the box `
    + `returned it${ typed }.`;
}
