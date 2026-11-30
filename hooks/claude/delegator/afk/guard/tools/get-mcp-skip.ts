import type { SkipRow } from '../../state/run-row-kinds.ts';
import { toolReasons } from './tool-reasons.ts';

// The skip kind of an MCP tool and why.
export interface McpSkip {
  readonly guard: Extract<SkipRow['guard'], 'others' | 'money'>;
  readonly cause: string;
}

const MCP_PREFIX = 'mcp__';
// Between the server and the tool in an MCP tool's name.
const SEGMENT_MARK = '__';
// Between the words of a segment: a mark that is no letter or digit, or a
// capital after a small letter or a digit (createIssue).
const WORD_BREAK = /[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/u;
const READ_WORDS: readonly string[] = [
  'get', 'list', 'search', 'read', 'fetch', 'query', 'find', 'describe',
];
const MONEY_WORDS: readonly string[] = [
  'buy', 'purchase', 'checkout', 'pay', 'payment', 'order', 'subscribe', 'charge',
];

// Why the guard skips an MCP tool, or undefined (W6, M18): the action word
// decides, so a tool whose tool segment starts with a read word passes,
// whatever follows it (`get_order`); any other is `money` when a word of its
// server or tool segment is a money word, and `others` otherwise. A tool
// that is no MCP tool is none.
export function getMcpSkip(tool: string): McpSkip | undefined {
  if (!tool.startsWith(MCP_PREFIX)) {
    return undefined;
  }

  const segments = tool.slice(MCP_PREFIX.length).split(SEGMENT_MARK);
  const action = toWords(segments.at(-1) ?? '')[0] ?? '';

  if (READ_WORDS.includes(action)) {
    return undefined;
  }

  return segments.flatMap(toWords).some((word) => MONEY_WORDS.includes(word))
    ? { guard: 'money', cause: toolReasons.mcp.money }
    : { guard: 'others', cause: toolReasons.mcp.others };
}

function toWords(segment: string): readonly string[] {
  return segment.split(WORD_BREAK)
    .filter((word) => word !== '')
    .map((word) => word.toLowerCase());
}
