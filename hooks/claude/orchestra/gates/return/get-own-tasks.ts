import { readFileSync } from 'node:fs';
import { isRecord } from '../../../../shared/is-record.ts';
import { getBlocks } from '../../../shared/transcript/get-blocks.ts';
import {
  readTranscriptLines,
  type TranscriptLine,
} from '../../../shared/transcript/read-transcript-lines.ts';
import type { RunningShell } from './parse-stop.ts';

// How a result of the Bash tool names the background task its command became:
// started there, or moved there while it ran, which can follow its output.
const TASK_LINE = /^Command (?:running in background with |was moved to the background \()ID: (\w+)/gmu;
// The same for a command that passed a time limit.
const LIMIT_LINE = /^Command did not complete .* moved to the background \(ID: (\w+)/gmu;

// The shells that a Bash call of the subagent itself started, by the results
// in its transcript, but for a command that passed a time limit its call had set:
// that the limit has passed is its result. A transcript that is missing or
// cannot be read names none.
export function getOwnTasks(
  shells: readonly RunningShell[],
  transcriptPath: string | undefined,
): RunningShell[] {
  if (shells.length === 0 || transcriptPath === undefined) {
    return [];
  }

  let text: string;

  try {
    text = readFileSync(transcriptPath, 'utf8');
  } catch {
    return [];
  }

  const ids = getTaskIds(readTranscriptLines(text));

  return shells.filter((shell) => ids.has(shell.id));
}

function getTaskIds(lines: readonly TranscriptLine[]): Set<string | undefined> {
  const calls = getBlocksOf(lines, 'assistant')
    .filter((block) => block.type === 'tool_use' && block.name === 'Bash');
  const unlimited = calls.filter(({ input }) => !isRecord(input) || input.timeout === undefined);

  return new Set([
    ...getNamedIds(lines, calls, TASK_LINE),
    ...getNamedIds(lines, unlimited, LIMIT_LINE),
  ]);
}

// The ids the pattern finds in the results of the calls.
function getNamedIds(
  lines: readonly TranscriptLine[],
  calls: readonly TranscriptLine[],
  pattern: RegExp,
): (string | undefined)[] {
  const asked = new Set(calls.map((call) => call.id));

  return getBlocksOf(lines, 'user')
    .filter((block) => block.type === 'tool_result' && asked.has(block.tool_use_id))
    .map((block) => block.content)
    .filter((content) => typeof content === 'string')
    .flatMap((content) => Array.from(content.matchAll(pattern), ([, id]) => id));
}

function getBlocksOf(lines: readonly TranscriptLine[], type: string): TranscriptLine[] {
  return lines.filter((line) => line.type === type).flatMap((line) => getBlocks(line));
}
