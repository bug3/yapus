import { readFileSync } from 'node:fs';
import { getBlocks } from '../../../shared/transcript/get-blocks.ts';
import {
  readTranscriptLines,
  type TranscriptLine,
} from '../../../shared/transcript/read-transcript-lines.ts';
import type { RunningShell } from './parse-stop.ts';

// How a result of the Bash tool names the background task its command became:
// started there, or moved there while it ran, which can follow its output.
const TASK_LINE = /^Command (?:running in background with ID: |was moved to the background \(ID: )(\w+)/gmu;

// The shells that a Bash call of the subagent itself started, by the results
// in its transcript. A transcript that is missing or cannot be read names none.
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
  const calls = new Set(getBlocksOf(lines, 'assistant')
    .filter((block) => block.type === 'tool_use' && block.name === 'Bash')
    .map((block) => block.id));
  const results = getBlocksOf(lines, 'user')
    .filter((block) => block.type === 'tool_result' && calls.has(block.tool_use_id))
    .map((block) => block.content)
    .filter((content) => typeof content === 'string');

  return new Set(results.flatMap((content) =>
    Array.from(content.matchAll(TASK_LINE), ([, id]) => id)));
}

function getBlocksOf(lines: readonly TranscriptLine[], type: string): TranscriptLine[] {
  return lines.filter((line) => line.type === type).flatMap((line) => getBlocks(line));
}
