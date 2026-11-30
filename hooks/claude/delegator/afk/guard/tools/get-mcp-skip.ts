import type { SkipRow } from '../../state/run-row-kinds.ts';
import { toolReasons } from './tool-reasons.ts';

// The skip kind of an MCP tool and why.
export interface McpSkip {
  readonly guard: Extract<SkipRow['guard'], 'others' | 'money'>;
  readonly cause: string;
}

// What starts the name of every MCP tool.
export const MCP_PREFIX = 'mcp__';

// Between the server and the tool in an MCP tool's name.
const SEGMENT_MARK = '__';
// Between the words of a segment: a mark that is no letter or digit, or a
// capital after a small letter or a digit (createIssue).
const WORD_BREAK = /[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/u;
// The verbs of a tool that only reads; `query` is none, since a database
// query writes as easily as it reads.
const READ_WORDS: readonly string[] = [
  'get', 'list', 'search', 'read', 'fetch', 'find', 'describe',
];
// The verbs that make a tool that starts with a read verb a write, in two
// kinds. A verb that is hardly ever a noun in a tool's name writes wherever
// it stands after the first word (`get_delete_log`, `search_replace`). A
// verb that is as often a noun writes only where a second action stands,
// right after a joining word or first in a later segment, so a read of that
// noun stays a read (`get_merge_request`, `get_and_merge_branch`).
const VERB_WORDS: readonly string[] = [
  'create', 'delete', 'remove', 'update', 'write', 'send', 'replace', 'destroy', 'purge',
  'wipe', 'drop', 'truncate', 'execute', 'exec', 'insert', 'upsert', 'modify', 'rename',
  'upload', 'publish', 'deploy', 'cancel', 'submit', 'transfer', 'invoke', 'trigger', 'grant',
  'revoke', 'invite', 'approve', 'reject', 'pay', 'buy', 'purchase', 'checkout', 'subscribe',
  'refund',
];
const NOUN_VERB_WORDS: readonly string[] = [
  'merge', 'run', 'post', 'push', 'order', 'set', 'add', 'put', 'patch', 'move', 'edit',
  'reset', 'clear', 'charge',
];
// The words after which a second action stands in a name.
const JOINING_WORDS: readonly string[] = ['and', 'then', 'or'];
const MONEY_WORDS: readonly string[] = [
  'buy', 'purchase', 'checkout', 'pay', 'payment', 'order', 'subscribe', 'charge',
];

// Why the guard skips an MCP tool, or undefined (W6, M18, M19, M23, M27):
// the action word decides, so a tool passes as a read when the first word
// after its server's name is a read word, no later word is a verb word, and
// no noun-verb word stands where a second action stands: right after `and`,
// `then` or `or`, or first in a later segment. Any other tool is `money`
// when a word of its whole name is a money word, and `others` otherwise. A
// tool that is no MCP tool is none.
export function getMcpSkip(tool: string): McpSkip | undefined {
  if (!tool.startsWith(MCP_PREFIX)) {
    return undefined;
  }

  const [server = '', ...segments] = tool.slice(MCP_PREFIX.length).split(SEGMENT_MARK);
  const segmentWords = segments.map(toWords);
  const words = segmentWords.flat();
  const [action = '', ...later] = words;
  // later[index] follows words[index].
  const secondActions = [
    ...segmentWords.slice(1).map((first) => first[0] ?? ''),
    ...later.flatMap((word, index) => (
      JOINING_WORDS.includes(words[index] ?? '') ? [word] : []
    )),
  ];
  const isRead = READ_WORDS.includes(action)
    && !later.some((word) => VERB_WORDS.includes(word))
    && !secondActions.some((word) => NOUN_VERB_WORDS.includes(word));

  if (isRead) {
    return undefined;
  }

  return [server, ...segments].flatMap(toWords).some((word) => MONEY_WORDS.includes(word))
    ? { guard: 'money', cause: toolReasons.mcp.money }
    : { guard: 'others', cause: toolReasons.mcp.others };
}

function toWords(segment: string): readonly string[] {
  return segment.split(WORD_BREAK)
    .filter((word) => word !== '')
    .map((word) => word.toLowerCase());
}
