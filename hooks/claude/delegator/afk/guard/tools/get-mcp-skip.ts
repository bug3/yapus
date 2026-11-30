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
// The verbs of a tool that writes or spends, which keep a read verb from
// making a tool a read where a second action stands (`get_or_create_order`).
const WRITE_WORDS: readonly string[] = [
  'create', 'delete', 'remove', 'update', 'set', 'add', 'put', 'patch', 'send', 'post', 'write',
  'replace', 'execute', 'exec', 'run', 'pay', 'buy', 'purchase', 'checkout', 'subscribe',
  'charge', 'refund', 'insert', 'upsert', 'edit', 'modify', 'move', 'rename', 'upload',
  'publish', 'merge', 'push', 'deploy', 'cancel', 'submit', 'transfer', 'drop', 'truncate',
  'invoke', 'trigger', 'grant', 'revoke', 'invite', 'approve', 'reject', 'purge', 'destroy',
  'clear', 'reset', 'wipe',
];
// The words after which a second action stands in a name.
const JOINING_WORDS: readonly string[] = ['and', 'then', 'or'];
const MONEY_WORDS: readonly string[] = [
  'buy', 'purchase', 'checkout', 'pay', 'payment', 'order', 'subscribe', 'charge',
];

// Why the guard skips an MCP tool, or undefined (W6, M18, M19, M23): the
// action word decides, so a tool passes as a read when the first word after
// its server's name is a read word and no write or spend word stands where
// a second action stands: right after `and`, `then` or `or`, or first in a
// later segment. A word that is also a noun cuts no read off (`get_post`,
// `get_workflow_run`), while `get_and_pay_invoice` and `list__delete_all`
// are no reads. Any other tool is `money` when a word of its whole name is a
// money word, and `others` otherwise. A tool that is no MCP tool is none.
export function getMcpSkip(tool: string): McpSkip | undefined {
  if (!tool.startsWith(MCP_PREFIX)) {
    return undefined;
  }

  const [server = '', ...segments] = tool.slice(MCP_PREFIX.length).split(SEGMENT_MARK);
  const segmentWords = segments.map(toWords);
  const words = segmentWords.flat();
  const laterActions = [
    ...segmentWords.slice(1).map((later) => later[0] ?? ''),
    ...words.flatMap((word, index) => (
      JOINING_WORDS.includes(words[index - 1] ?? '') ? [word] : []
    )),
  ];
  const isRead = READ_WORDS.includes(words[0] ?? '')
    && !laterActions.some((word) => WRITE_WORDS.includes(word));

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
