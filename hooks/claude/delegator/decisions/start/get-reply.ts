import { formatMessage } from '../../../../shared/format-message.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import type { Context } from './get-context.ts';

export const PROGRAM = 'delegator decisions start';

// What the hook prints: nothing, a line on stdout at exit 0, or one line on
// stderr at exit 2.
export type Reply =
  | { readonly kind: 'silence' }
  | { readonly kind: 'stdout'; readonly line: string }
  | { readonly kind: 'stderr'; readonly line: string };

// The reply to the hook's context and to the write of the session's record
// file, whose failure is given or undefined. A failed write takes no start
// text away: it goes beside the start text, or alone, as the hook's
// systemMessage, which the person sees at exit 0. When the context fails
// itself, the hook exits 2, at which SessionStart shows the person stderr
// alone, so the failed write joins that line.
export function getReply(context: Context, writeFailure: string | undefined): Reply {
  switch (context.kind) {
    case 'silence':
      return writeFailure === undefined
        ? { kind: 'silence' }
        : { kind: 'stdout', line: addSystemMessage({}, writeFailure) };
    case 'output':
      return {
        kind: 'stdout',
        line: writeFailure === undefined
          ? context.json
          : addSystemMessage(readOutput(context.json), writeFailure),
      };
    case 'failure':
      return {
        kind: 'stderr',
        line: formatMessage(
          PROGRAM,
          writeFailure === undefined ? context.detail : `${ writeFailure }; ${ context.detail }`,
        ),
      };
  }
}

function addSystemMessage(output: Readonly<Record<string, unknown>>, detail: string): string {
  return JSON.stringify({ ...output, systemMessage: formatMessage(PROGRAM, detail) });
}

// The context's output, which getContext prints as a JSON object; another
// value is a defect of the hook.
function readOutput(json: string): Readonly<Record<string, unknown>> {
  const output: unknown = JSON.parse(json);

  if (!isRecord(output)) {
    throw new Error('the start output is not a JSON object');
  }

  return output;
}
