import { readFileSync } from 'node:fs';
import { isRecord } from '../../../../shared/is-record.ts';
import type { StoredRow } from '../../../shared/afk/record/read-run-rows.ts';
import { getBlocks } from '../../../shared/transcript/get-blocks.ts';
import {
  readTranscriptLines, type TranscriptLine,
} from '../../../shared/transcript/read-transcript-lines.ts';

// The items of the judge rows whose diff the reviewer's task names: those in the
// last message sent to it that names one, its launch or a later message. What a
// tool gave back is no message. None when the transcript is not given or cannot
// be read, or when no message names a diff.
export function getTaskItems(
  transcriptPath: string | undefined,
  rows: readonly StoredRow[],
): readonly string[] {
  const judged = new Map(rows.flatMap(({ kind, fields: { item, diff } }) =>
    kind === 'judge' && typeof item === 'string' && typeof diff === 'string'
      ? [[item, diff] as const] : []));
  const named = getMessages(transcriptPath).map((message) =>
    [...judged].filter(([, diff]) => message.includes(diff)).map(([item]) => item));

  return named.findLast((items) => items.length > 0) ?? [];
}

function getMessages(transcriptPath: string | undefined): readonly string[] {
  if (transcriptPath === undefined) {
    return [];
  }

  let text: string;

  try {
    text = readFileSync(transcriptPath, 'utf8');
  } catch {
    return [];
  }

  return readTranscriptLines(text).filter(({ type }) => type === 'user').map(getText);
}

// The text of a line's message, a string or a list of blocks, without its tool results.
function getText(line: TranscriptLine): string {
  const { message } = line;

  return isRecord(message) && typeof message.content === 'string'
    ? message.content
    : getBlocks(line).map(({ text }) => typeof text === 'string' ? text : '').join('\n');
}
