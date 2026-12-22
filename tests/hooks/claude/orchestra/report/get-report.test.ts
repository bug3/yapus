import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getReport } from '../../../../../hooks/claude/orchestra/report/get-report.ts';
import { readShippedWords } from '../read-shipped-words.ts';

const WORDS = readShippedWords();

const LINES = [
  '{"time":"2026-10-24T16:02:11Z","hook":"launch","sessionId":"s1","subject":"orchestra:runner",'
    + '"allowed":true,"reason":"","description":"[standard] S1 run it","toolUseId":"t1"}',
  '{"time":"2026-10-24T16:02:12Z","hook":"return","sessionId":"s1","subject":"orchestra:runner",'
    + '"allowed":true,"reason":"","agentId":"a1","status":"DONE","length":43}',
  '{"time":"2026-10-24T16:02:13Z","hook":"end","sessionId":"s1","subject":"orchestra:runner",'
    + '"toolUseId":"t1","agentId":"a1","status":"completed","durationMs":1444,"capped":false}',
  'not a row',
  '{"time":"2026-10-24T16:03:00Z","hook":"launch","sessionId":"s2","subject":"orchestra:reader",'
    + '"allowed":false,"reason":"start the description with the depth in brackets",'
    + '"description":"x"}',
];
const TEXT = `${ LINES.join('\n') }\n`;
const BUG_HUNTER_ROW = '\n| unused agent type | orchestra:bug-hunter | ';

test('reports the extent, the agent types, the rules and the refusals of a record text', () => {
  const markdown = getReport('/d/agents.jsonl', TEXT, { words: WORDS, bugHunt: 'off' });

  assert.match(
    markdown,
    /: 4 rows, 1 skipped, 2 sessions, from 2026-10-24T16:02:11Z to 2026-10-24T16:03:00Z\.\n/u,
  );
  assert.match(
    markdown,
    /\n\| orchestra:reader \| 0 \| 1 \| 0 \| 0 \| 0 \| 0 \| 0 \| 0 \| {2}\| - \| - \| - \|\n/u,
  );
  assert.match(
    markdown,
    /\n\| orchestra:runner \| 1 \| 0 \| 1 \| 0 \| 0 \| 1 \| 0 \| 1 \| {2}\| 1 \| - \| - \|\n/u,
  );
  assert.match(markdown, /\n\| unused agent type \| orchestra:builder \| 0 launches in 2 sessions \| 2 \| /u);
  assert.match(markdown, /\n\| start the description with the depth in brackets \| 1 \|\n$/u);
});

test('reports Codex calls by use independently of courier completions', () => {
  const call = {
    hook: 'codex', subject: 'orchestra:codex', sessionId: 's1', time: '2026-10-24T16:02:00Z',
    use: 'hands', access: 'write', model: 'gpt-x', effort: 'high', status: 'answered',
    tokens: 4923, durationMs: 10000,
  };
  const lines = [
    call, { ...call, status: 'failed', tokens: 0, durationMs: 1000 },
    { ...call, status: 'stopped', tokens: 7000, durationMs: 60000 },
    { ...call, use: 'hunt', tokens: 200, durationMs: 3000 },
  ].map((job, id) => JSON.stringify({ ...job, agentId: String(id) }));
  const reading = { words: WORDS, bugHunt: 'off' } as const;
  const markdown = getReport('/d/agents.jsonl', lines.join('\n'), reading);

  assert.ok(markdown.includes('| hands | 3 | 1 | 1 | 1 | 10 | 4923 |'));
  assert.ok(markdown.includes('| hunt | 1 | 1 | 0 | 0 | 3 | 200 |'));
  assert.doesNotMatch(getReport('/d/agents.jsonl', TEXT, reading), /## Codex/u);
});

test('names the bug-hunter an unused agent type only while the bug hunt is on', () => {
  const off = getReport('/d/agents.jsonl', TEXT, { words: WORDS, bugHunt: 'off' });
  const on = getReport('/d/agents.jsonl', TEXT, { words: WORDS, bugHunt: 'on' });

  assert.deepEqual([off.includes(BUG_HUNTER_ROW), on.includes(BUG_HUNTER_ROW)], [false, true]);
});

test('prints a REWORK of a review the main agent launched as tied to no agent', () => {
  const lines = [
    '{"time":"2026-10-24T16:02:00Z","hook":"end","sessionId":"s1","subject":"orchestra:builder",'
      + '"agentId":"a0","status":"completed","capped":false}',
    '{"time":"2026-10-24T16:02:11Z","hook":"launch","sessionId":"s1",'
      + '"subject":"orchestra:diff-reviewer","allowed":true,"reason":"",'
      + '"description":"[standard] review the diff","toolUseId":"t1"}',
    '{"time":"2026-10-24T16:02:12Z","hook":"return","sessionId":"s1",'
      + '"subject":"orchestra:diff-reviewer","allowed":true,"reason":"","agentId":"a1",'
      + '"status":"DONE","verdict":"REWORK","length":43}',
    '{"time":"2026-10-24T16:02:13Z","hook":"end","sessionId":"s1",'
      + '"subject":"orchestra:diff-reviewer","toolUseId":"t1","agentId":"a1",'
      + '"status":"completed","capped":false}',
  ];
  const markdown = getReport('/d/agents.jsonl', `${ lines.join('\n') }\n`,
    { words: WORDS, bugHunt: 'off' });

  assert.match(markdown, /\n\| rework after builder \| orchestra:builder \| 0 of 1, 0 percent \| /u);
  assert.match(markdown, /\n\| rework tied to no agent \| - \| 1 sent back \| 1 \| none: the record ties these reviews to no agent \| ok \|\n/u);
});
