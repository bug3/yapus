import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../../../../shared/is-record.ts';
import { getBlocks } from '../../../shared/transcript/get-blocks.ts';
import {
  readTranscriptLines, type TranscriptLine,
} from '../../../shared/transcript/read-transcript-lines.ts';

const FRAME_END = 'The computed task text follows:';

// The first user message in the agent's transcript. Only a workflow wraps
// the task in a frame. A missing or unreadable brief gives an empty question.
export function readBrief(transcript: string, agentId: string): string {
  const { lines, isWorkflow } = readAgent(transcript, agentId);
  const text = messageText(lines.find((line) => line.type === 'user'));

  return isWorkflow ? unframe(text) : text;
}

// Claude records tools and hook retries as user turns too.
export function hasFollowUp(transcript: string, agentId: string, endedAt: string): boolean {
  const end = Date.parse(endedAt);

  return readAgent(transcript, agentId).lines.some((line) => {
    if (line.type !== 'user' || line.isMeta === true || line.toolUseResult !== undefined
      || typeof line.timestamp !== 'string' || !(Date.parse(line.timestamp) > end)) {
      return false;
    }

    if (getBlocks(line).some((block) => block.type === 'tool_result')) {
      return false;
    }

    const text = messageText(line).trim();

    return text !== '' && !/^(?:SubagentStop|Stop) hook feedback:/u.test(text);
  });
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

function messageText(user: TranscriptLine | undefined): string {
  if (user === undefined || !isRecord(user.message)) {
    return '';
  }

  return typeof user.message.content === 'string'
    ? user.message.content
    : getBlocks(user).filter((block) => block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text).join('\n');
}

function unframe(message: string): string {
  const end = message.indexOf(FRAME_END);

  if (end < 0) {
    return message;
  }

  const lines = message.slice(end + FRAME_END.length).split(/\r?\n/u);
  const indent = lines.reduce((least, line) => {
    const start = line.search(/\S/u);

    return start < 0 ? least : Math.min(start, least);
  }, Infinity);

  return lines.map((line) => line.slice(indent)).join('\n').trim();
}
