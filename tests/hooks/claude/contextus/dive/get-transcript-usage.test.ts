import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getTranscriptUsage,
} from '../../../../../hooks/claude/contextus/dive/get-transcript-usage.ts';

// 2026-01-01T00:00:00.000Z
const MIDNIGHT_MS = 1767225600000;
const NO_USAGE = {
  turns: 0,
  outputTokens: 0,
  inputTokens: 0,
  cacheReadTokens: 0,
  firstMs: undefined,
  lastMs: undefined,
  models: [],
  tools: {},
  toolsNotHeld: {},
  fetches: {},
};
// The answer of Claude Code 2.1.330 to a call of Bash by a workflow agent
// without it.
const NOT_HELD_ANSWER =
  '<tool_use_error>Error: No such tool available: Bash. Bash is not among the tools available here. Continue with the tools you have.</tool_use_error>';
// The answer of WebFetch to a fetch that brought a status and no page.
const HTTP_429_ANSWER = 'The server returned HTTP 429 Too Many Requests.';
const USAGE = {
  input_tokens: 10,
  output_tokens: 5,
  cache_creation_input_tokens: 100,
  cache_read_input_tokens: 200,
};

function toText(...lines: readonly unknown[]): string {
  return lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n');
}

function makeResponse(id: string, message: Readonly<Record<string, unknown>>): unknown {
  return { type: 'assistant', message: { id, ...message } };
}

function makeToolLine(id: string, name: unknown): unknown {
  return makeResponse(id, { content: [{ type: 'tool_use', id: 't1', name }] });
}

function makeCallLine(callId: string, name: string): unknown {
  return makeResponse(`m-${ callId }`, { content: [{ type: 'tool_use', id: callId, name }] });
}

function makeFetchLine(callId: string, url: unknown): unknown {
  return makeResponse(`m-${ callId }`, {
    content: [{ type: 'tool_use', id: callId, name: 'WebFetch', input: { url } }],
  });
}

function makeAnswerLine(callId: string, fields: Readonly<Record<string, unknown>>): unknown {
  return {
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: callId, ...fields }] },
  };
}

test('counts the turns, tokens, times, models and tools of a transcript', () => {
  const text = toText(
    { type: 'user', timestamp: '2026-01-01T00:00:00.000Z', message: { content: 'go' } },
    {
      type: 'assistant',
      timestamp: '2026-01-01T00:00:01.000Z',
      message: {
        id: 'm1',
        model: 'model-a',
        usage: USAGE,
        content: [{ type: 'tool_use', id: 't1', name: 'Read' }],
      },
    },
    {
      type: 'assistant',
      timestamp: '2026-01-01T00:00:12.500Z',
      message: {
        id: 'm2',
        model: 'model-b',
        usage: { input_tokens: 20, output_tokens: 7 },
        content: [{ type: 'text', text: 'done' }],
      },
    },
  );

  assert.deepEqual(getTranscriptUsage(text), {
    turns: 2,
    outputTokens: 12,
    inputTokens: 130,
    cacheReadTokens: 200,
    firstMs: MIDNIGHT_MS,
    lastMs: MIDNIGHT_MS + 12500,
    models: ['model-a', 'model-b'],
    tools: { Read: 1 },
    toolsNotHeld: {},
    fetches: {},
  });
});

test('counts an API response written on two lines once in turns and tokens', () => {
  const usage = getTranscriptUsage(toText(
    makeResponse('m1', { usage: USAGE }),
    makeResponse('m1', { usage: USAGE }),
  ));

  assert.deepEqual(
    [usage.turns, usage.outputTokens, usage.inputTokens, usage.cacheReadTokens],
    [1, 5, 110, 200],
  );
});

test('counts the tool calls of every line of one response, by name', () => {
  const text = toText(
    makeToolLine('m1', 'Read'),
    makeToolLine('m1', 'Grep'),
    makeToolLine('m2', 'Read'),
  );

  assert.deepEqual(getTranscriptUsage(text).tools, { Read: 2, Grep: 1 });
});

test('counts a call answered with no such tool apart from the call of a tool that ran', () => {
  const usage = getTranscriptUsage(toText(
    makeCallLine('t1', 'Bash'),
    makeAnswerLine('t1', { is_error: true, content: NOT_HELD_ANSWER }),
    makeCallLine('t2', 'Read'),
    makeAnswerLine('t2', { content: 'the text of a file' }),
  ));

  assert.deepEqual([usage.tools, usage.toolsNotHeld], [{ Read: 1 }, { Bash: 1 }]);
});

test('counts a call answered with another error as a tool held', () => {
  const usage = getTranscriptUsage(toText(
    makeCallLine('t1', 'Read'),
    makeAnswerLine('t1', { is_error: true, content: 'File does not exist.' }),
  ));

  assert.deepEqual([usage.tools, usage.toolsNotHeld], [{ Read: 1 }, {}]);
});

test('counts a call whose answer is no error and quotes the words as a tool held', () => {
  const usage = getTranscriptUsage(toText(
    makeCallLine('t1', 'Bash'),
    makeAnswerLine('t1', { content: NOT_HELD_ANSWER }),
  ));

  assert.deepEqual([usage.tools, usage.toolsNotHeld], [{ Bash: 1 }, {}]);
});

test('counts a call that failed with an output quoting the words of another tool as held', () => {
  const usage = getTranscriptUsage(toText(
    makeCallLine('t1', 'Bash'),
    makeAnswerLine('t1', {
      is_error: true,
      content: 'Exit code 1\nError: No such tool available: Read. Read is not among the tools',
    }),
  ));

  assert.deepEqual([usage.tools, usage.toolsNotHeld], [{ Bash: 1 }, {}]);
});

test('counts a call with no answer as a tool held', () => {
  const usage = getTranscriptUsage(toText(makeCallLine('t1', 'Bash')));

  assert.deepEqual([usage.tools, usage.toolsNotHeld], [{ Bash: 1 }, {}]);
});

test('counts the WebFetch calls per host and the ones answered with an error or no page', () => {
  const usage = getTranscriptUsage(toText(
    makeFetchLine('t1', 'https://a.example/one'),
    makeAnswerLine('t1', {
      content: `${ HTTP_429_ANSWER }\n\nThe response body was not retrieved.`,
    }),
    makeFetchLine('t2', 'https://a.example/two'),
    makeAnswerLine('t2', {
      content: 'REDIRECT DETECTED: The URL redirects to a location that was not fetched',
    }),
    makeFetchLine('t3', 'https://a.example/three'),
    makeAnswerLine('t3', { content: 'The page says the server returned HTTP 429.' }),
    makeFetchLine('t4', 'https://b.example/'),
    makeAnswerLine('t4', {
      is_error: true,
      content: 'Claude Code is unable to fetch from b.example',
    }),
  ));

  assert.deepEqual([usage.tools, usage.fetches], [
    { WebFetch: 4 },
    Object.fromEntries([
      ['a.example', { fetches: 3, failed: 2 }],
      ['b.example', { fetches: 1, failed: 1 }],
    ]),
  ]);
});

test('counts a WebFetch call written twice under one id once', () => {
  const usage = getTranscriptUsage(toText(
    makeFetchLine('t1', 'https://a.example/'),
    makeFetchLine('t1', 'https://a.example/'),
    makeAnswerLine('t1', { is_error: true, content: 'getaddrinfo ENOTFOUND a.example' }),
  ));

  assert.deepEqual(usage.fetches, Object.fromEntries([['a.example', { fetches: 1, failed: 1 }]]));
  assert.deepEqual(usage.tools, Object.fromEntries([['WebFetch', 1]]));
});

test('reads the host of a fetch up to the first /, ?, # or :, lowercased, whole with @', () => {
  const usage = getTranscriptUsage(toText(
    makeFetchLine('t1', 'https://API.Example.com/x'),
    makeFetchLine('t2', 'https://api.example.com?q=1'),
    makeFetchLine('t3', 'https://api.example.com#top'),
    makeFetchLine('t4', 'https://api.example.com:8443/x'),
    makeFetchLine('t5', 'https://a.example@b.example/x'),
    makeFetchLine('t6', 'https://github.com:x@evil.example/x'),
  ));

  assert.deepEqual(usage.fetches, Object.fromEntries([
    ['api.example.com', { fetches: 4, failed: 0 }],
    ['a.example@b.example', { fetches: 1, failed: 0 }],
    ['github.com:x@evil.example', { fetches: 1, failed: 0 }],
  ]));
});

test('counts no fetch for a WebFetch call without a URL or a call of another tool', () => {
  const usage = getTranscriptUsage(toText(
    makeFetchLine('t1', 7),
    makeFetchLine('t2', 'a.example/x'),
    makeResponse('m3', {
      content: [
        { type: 'tool_use', id: 't3', name: 'WebSearch', input: { url: 'https://a.example/' } },
      ],
    }),
  ));

  assert.deepEqual([usage.tools, usage.fetches], [{ WebFetch: 2, WebSearch: 1 }, {}]);
});

test('counts no tool call without a name', () => {
  assert.deepEqual(getTranscriptUsage(toText(makeToolLine('m1', 7))).tools, {});
});

test('counts no block that is not a tool call', () => {
  const text = toText(makeResponse('m1', { content: [{ type: 'text', name: 'Read' }] }));

  assert.deepEqual(getTranscriptUsage(text).tools, {});
});

test('reads no response and no tool call from a line that is not an assistant line', () => {
  const text = toText({
    type: 'api-request-blob',
    message: {
      id: 'm1',
      model: 'model-a',
      usage: USAGE,
      content: [{ type: 'tool_use', id: 't1', name: 'Read' }],
    },
  });

  assert.deepEqual(getTranscriptUsage(text), NO_USAGE);
});

test('adds the cache-write tokens to the input tokens', () => {
  const text = toText(makeResponse('m1', {
    usage: { input_tokens: 3, cache_creation_input_tokens: 40 },
  }));

  assert.equal(getTranscriptUsage(text).inputTokens, 43);
});

test('counts a response without usage as a turn of no tokens', () => {
  const usage = getTranscriptUsage(toText(makeResponse('m1', {})));

  assert.deepEqual(
    [usage.turns, usage.outputTokens, usage.inputTokens, usage.cacheReadTokens],
    [1, 0, 0, 0],
  );
});

test('counts a usage field that is not a number as 0', () => {
  const text = toText(makeResponse('m1', { usage: { input_tokens: '9', output_tokens: 4 } }));
  const usage = getTranscriptUsage(text);

  assert.deepEqual([usage.inputTokens, usage.outputTokens], [0, 4]);
});

test('leaves out an assistant message without an id', () => {
  const text = toText({ type: 'assistant', message: { model: 'model-a', usage: USAGE } });

  assert.deepEqual(getTranscriptUsage(text), NO_USAGE);
});

test('names each model once, in the order of its first response', () => {
  const text = toText(
    makeResponse('m1', { model: 'model-b' }),
    makeResponse('m2', { model: 'model-a' }),
    makeResponse('m3', { model: 'model-b' }),
    makeResponse('m4', {}),
  );

  assert.deepEqual(getTranscriptUsage(text).models, ['model-b', 'model-a']);
});

test('gives the earliest and the latest time, whatever the order and the type of a line', () => {
  const usage = getTranscriptUsage(toText(
    { type: 'assistant', timestamp: '2026-01-01T00:00:05.000Z' },
    { type: 'user', timestamp: '2026-01-01T00:00:09.000Z' },
    { type: 'system', timestamp: '2026-01-01T00:00:02.000Z' },
  ));

  assert.deepEqual([usage.firstMs, usage.lastMs], [MIDNIGHT_MS + 2000, MIDNIGHT_MS + 9000]);
});

test('leaves out a time that is not a date and one that is not a text', () => {
  const usage = getTranscriptUsage(toText(
    { type: 'user', timestamp: 'soon' },
    { type: 'user', timestamp: '2026-01-01T00:00:03.000Z' },
    { type: 'user', timestamp: 4 },
  ));

  assert.deepEqual([usage.firstMs, usage.lastMs], [MIDNIGHT_MS + 3000, MIDNIGHT_MS + 3000]);
});

test('skips a line that does not parse', () => {
  const text = toText('{"type":"assist', makeResponse('m1', { usage: USAGE }), 'not json');

  assert.equal(getTranscriptUsage(text).turns, 1);
});

test('gives zeros and no times for an empty text', () => {
  assert.deepEqual(getTranscriptUsage(''), NO_USAGE);
});
