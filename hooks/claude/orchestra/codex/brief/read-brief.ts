import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../../../../shared/is-record.ts';
import { getBlocks } from '../../../shared/transcript/get-blocks.ts';
import {
  readTranscriptLines, type TranscriptLine,
} from '../../../shared/transcript/read-transcript-lines.ts';

const FRAME_END = 'The computed task text follows:';

// The task the agent was launched with: its first user message, or the framed
// one in a workflow. Claude Code can put the person's request before that one,
// in words that may hold the frame's own, so the last framed message before the
// agent's first answer counts. A missing or unreadable brief gives an empty
// question, as does a workflow with no framed task: any other text would go to
// Codex as the question.
export function readBrief(transcript: string, agentId: string): string {
  const { lines, isWorkflow } = readAgent(transcript, agentId);
  const answerIndex = lines.findIndex((line) => line.type === 'assistant');
  const opening = answerIndex < 0 ? lines : lines.slice(0, answerIndex);
  const messages = opening.filter((line) => line.type === 'user').map((line) => messageText(line));

  return (isWorkflow ? readFramedTask(messages) : messages[0]) ?? '';
}

function readAgent(transcript: string, agentId: string) {
  const agents = join(transcript.replace(/\.jsonl$/u, ''), 'subagents');
  const file = `agent-${ agentId }.jsonl`;
  const direct = join(agents, file);
  const workflows = join(agents, 'workflows');

  try {
    const isWorkflow = !existsSync(direct);
    const path = isWorkflow ? readdirSync(workflows).map((id) => join(workflows, id, file))
      .find((entry) => existsSync(entry)) : direct;
    const lines = path === undefined ? [] : readTranscriptLines(readFileSync(path, 'utf8'));

    return { isWorkflow, lines };
  } catch {
    return { isWorkflow: false, lines: [] };
  }
}

function messageText(user: TranscriptLine): string {
  if (!isRecord(user.message)) {
    return '';
  }

  return typeof user.message.content === 'string'
    ? user.message.content
    : getBlocks(user).filter((block) => block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text).join('\n');
}

function readFramedTask(messages: readonly string[]): string | undefined {
  const framed = messages.findLast((message) => message.includes(FRAME_END));

  return framed === undefined ? undefined : unframe(framed);
}

function unframe(message: string): string {
  const end = message.indexOf(FRAME_END);
  const lines = message.slice(end + FRAME_END.length).split(/\r?\n/u);
  const indent = lines.reduce((least, line) => {
    const start = line.search(/\S/u);

    return start < 0 ? least : Math.min(start, least);
  }, Infinity);

  return lines.map((line) => line.slice(indent)).join('\n').trim();
}
