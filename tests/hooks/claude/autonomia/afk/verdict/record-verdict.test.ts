import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  appendRunRow,
} from '../../../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import {
  recordVerdict,
} from '../../../../../../hooks/claude/autonomia/afk/verdict/record-verdict.ts';
import { type AfkRun, makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const TIME = '2026-11-30T12:00:00.000Z';
const ROWS = [
  { kind: 'judge', item: 'F2', diff: '/d/F2.diff', hash: 'old' },
  { kind: 'judge', item: 'F3', diff: '/d/F3.diff', hash: 'other' },
  { kind: 'judge', item: 'F2', diff: '/d/F2.diff', hash: 'read' },
  { kind: 'judge-agent', item: 'F2', agentId: 'a1' },
  { kind: 'judge', item: 'F2', diff: '/d/F2.diff', hash: 'later' },
];
// The verdict row of agent a1 on F2 as the sixth row, its verdict aside.
const F2_VERDICT = { n: 6, time: TIME, kind: 'verdict', item: 'F2', hash: 'read', agentId: 'a1' };

test('writes a verdict row for the item the reviewer\'s judge-agent row names', (t) => {
  const run = makeRun(t);
  const recorded = recordVerdict(getInput(run, 'DONE\nREWORK with 2 defects\n- a'));

  assert.deepEqual(recorded, { kind: 'recorded', n: 6 });
  assert.deepEqual(readRows(run).at(-1), {
    n: 6,
    time: TIME,
    kind: 'verdict',
    item: 'F2',
    verdict: 'REWORK',
    hash: 'read',
    agentId: 'a1',
  });
});

test('writes a verdict row for a review of the finish list with its judge row\'s hash', (t) => {
  const run = makeRun(t);
  const { runDirectory } = run.state;

  appendRunRow(runDirectory, { kind: 'judge', item: 'R1', diff: '/d/R1.diff', hash: 'r1' }, TIME);
  appendRunRow(runDirectory, { kind: 'judge-agent', item: 'R1', agentId: 'a2' }, TIME);
  const recorded = recordVerdict(
    getInput(run, 'DONE\nREWORK: G1 can stay unreached', { agentId: 'a2' }),
  );

  assert.deepEqual(recorded, { kind: 'recorded', n: 8 });
  assert.deepEqual(readRows(run).at(-1), {
    n: 8,
    time: TIME,
    kind: 'verdict',
    item: 'R1',
    verdict: 'REWORK',
    hash: 'r1',
    agentId: 'a2',
  });
});

test('writes a verdict row for a direction review with its judge row\'s hash', (t) => {
  const run = makeRun(t);
  const { runDirectory } = run.state;

  appendRunRow(runDirectory, { kind: 'judge', item: 'D1', diff: '/d/D1.diff', hash: 'd1' }, TIME);
  appendRunRow(runDirectory, { kind: 'judge-agent', item: 'D1', agentId: 'a3' }, TIME);
  const recorded = recordVerdict(getInput(run, 'DONE\nAPPROVE', { agentId: 'a3' }));

  assert.deepEqual(recorded, { kind: 'recorded', n: 8 });
  assert.partialDeepStrictEqual(readRows(run).at(-1), {
    kind: 'verdict',
    item: 'D1',
    verdict: 'APPROVE',
    hash: 'd1',
    agentId: 'a3',
  });
});

test('writes the verdict for the diff the task names when another was opened after it', (t) => {
  const run = makeRun(t);
  const task = writeTranscript(run, [asked('Judge the diff file /d/R2.diff against this.')]);

  appendRows(run, [judge('R1'), judge('R2'), read('R2'), read('R1')]);
  recordVerdict(getInput(run, 'DONE\nAPPROVE', { agentId: 'a2', task }));

  assert.partialDeepStrictEqual(readRows(run).at(-1), {
    kind: 'verdict', item: 'R2', hash: 'R2', agentId: 'a2',
  });
});

test('writes the verdict for the diff a later message names', (t) => {
  const run = makeRun(t);
  const task = writeTranscript(run, [
    asked('Judge the diff file /d/R2.diff against this.'),
    asked('Now judge /d/F6.diff.'),
    asked('Give your verdict line plain.'),
  ]);

  appendRows(run, [judge('R2'), judge('F6'), read('R2'), read('F6'), read('R2')]);
  recordVerdict(getInput(run, 'DONE\nREWORK', { agentId: 'a2', task }));

  assert.partialDeepStrictEqual(readRows(run).at(-1), { kind: 'verdict', item: 'F6' });
});

test('takes a path in what a tool gave back for no task', (t) => {
  const run = makeRun(t);
  const task = writeTranscript(run, [
    asked('Judge the diff file /d/R2.diff against this.'),
    { type: 'user', message: { role: 'user', content: [
      { type: 'tool_result', content: [{ type: 'text', text: '/d/R1.diff' }] },
    ] } },
  ]);

  appendRows(run, [judge('R1'), judge('R2'), read('R2'), read('R1')]);
  recordVerdict(getInput(run, 'DONE\nAPPROVE', { agentId: 'a2', task }));

  assert.partialDeepStrictEqual(readRows(run).at(-1), { kind: 'verdict', item: 'R2' });
});

test('records no verdict for a task that names two diffs', (t) => {
  const run = makeRun(t);
  const task = writeTranscript(run, [asked('Judge /d/R3.diff and, after it, /d/R4.diff.')]);

  appendRows(run, [judge('R3'), judge('R4'), read('R3'), read('R4')]);

  assert.deepEqual(recordVerdict(getInput(run, 'DONE\nAPPROVE', { agentId: 'a2', task })), {
    kind: 'none',
    why: 'the task of agent a2 names the diffs of R3, R4, and one return holds one verdict',
  });
});

test('records no verdict when the reviewer did not read the diff its task names', (t) => {
  const run = makeRun(t);
  const task = writeTranscript(run, [asked('Judge the diff file /d/R2.diff against this.')]);

  appendRows(run, [judge('R1'), judge('R2'), read('R1')]);

  assert.deepEqual(recordVerdict(getInput(run, 'DONE\nAPPROVE', { agentId: 'a2', task })), {
    kind: 'none', why: 'agent a2 read no judge diff of the run',
  });
});

test('writes the verdict for the diff that a message sent to a working reviewer names', (t) => {
  const run = makeRun(t);
  const task = writeTranscript(run, [
    asked('Judge the diff file /d/F5.diff against this.'),
    queued('Judge /d/F6.diff instead.', 'coordinator'),
    queued('<task-notification>/d/F5.diff</task-notification>', 'task-notification'),
  ]);

  appendRows(run, [judge('F5'), judge('F6'), read('F5'), read('F6')]);
  recordVerdict(getInput(run, 'DONE\nAPPROVE', { agentId: 'a2', task }));

  assert.partialDeepStrictEqual(readRows(run).at(-1), { kind: 'verdict', item: 'F6' });
});

test('writes the verdict for the one diff that was read when the task is not known', (t) => {
  const run = makeRun(t);

  appendRows(run, [judge('R2'), read('R2')]);
  recordVerdict(getInput(run, 'DONE\nAPPROVE', { agentId: 'a2', task: '/missing.jsonl' }));

  assert.partialDeepStrictEqual(readRows(run).at(-1), { kind: 'verdict', item: 'R2' });
});

test('records no verdict when the task is not known and two diffs were read', (t) => {
  const run = makeRun(t);

  appendRows(run, [judge('R1'), judge('R2'), read('R1'), read('R2')]);

  assert.deepEqual(
    recordVerdict(getInput(run, 'DONE\nAPPROVE', { agentId: 'a2', task: '/missing.jsonl' })),
    { kind: 'none', why: 'agent a2 read the diffs of R1, R2, and no task of it names one' },
  );
});

test('reads APPROVE on the line after the status word past blank lines', (t) => {
  const run = makeRun(t);

  recordVerdict(getInput(run, '\nDONE\n\n  APPROVE, nits: none\n'));

  assert.deepEqual(readRows(run).at(-1), {
    n: 6,
    time: TIME,
    kind: 'verdict',
    item: 'F2',
    verdict: 'APPROVE',
    hash: 'read',
    agentId: 'a1',
  });
});

test('reads APPROVE past the marks of **APPROVE.**', (t) => {
  const run = makeRun(t);
  const recorded = recordVerdict(getInput(run, 'DONE\n**APPROVE.** No defects.'));

  assert.deepEqual(recorded, { kind: 'recorded', n: 6 });
  assert.deepEqual(readRows(run).at(-1), { ...F2_VERDICT, verdict: 'APPROVE' });
});

test('reads REWORK past the marks of **REWORK:**', (t) => {
  const run = makeRun(t);
  const recorded = recordVerdict(getInput(run, 'DONE\n**REWORK:** 2 defects'));

  assert.deepEqual(recorded, { kind: 'recorded', n: 6 });
  assert.deepEqual(readRows(run).at(-1), { ...F2_VERDICT, verdict: 'REWORK' });
});

test('reads REWORK past the marks of a trailing period', (t) => {
  const run = makeRun(t);
  const recorded = recordVerdict(getInput(run, 'DONE\nREWORK. 2 defects'));

  assert.deepEqual(recorded, { kind: 'recorded', n: 6 });
  assert.deepEqual(readRows(run).at(-1), { ...F2_VERDICT, verdict: 'REWORK' });
});

test('records nothing for APPROVED, a longer word once its marks are stripped', (t) => {
  const run = makeRun(t);
  const recorded = recordVerdict(getInput(run, 'DONE\n**APPROVED.**'));

  assert.equal(recorded.kind, 'none');
  assert.equal(readRows(run).length, ROWS.length);
});

test('records nothing for Verdict: APPROVE, whose first word past its marks is Verdict', (t) => {
  const run = makeRun(t);
  const recorded = recordVerdict(getInput(run, 'DONE\nVerdict: APPROVE'));

  assert.equal(recorded.kind, 'none');
  assert.equal(readRows(run).length, ROWS.length);
});

const IGNORED = [
  ['a return without a verdict line', 'DONE\nThe diff looks fine.', 'a1'],
  ['a verdict on the status line', 'APPROVE\n', 'a1'],
  ['a verdict inside a word', 'DONE\nAPPROVED', 'a1'],
  ['a verdict past the second line', 'DONE\nnotes\nAPPROVE', 'a1'],
  ['a reviewer that read no diff', 'DONE\nAPPROVE', 'a2'],
] as const;

for (const [name, message, agentId] of IGNORED) {
  test(`records nothing for ${ name }`, (t) => {
    const run = makeRun(t);
    const recorded = recordVerdict(getInput(run, message, { agentId }));

    assert.equal(recorded.kind, 'none');
    assert.equal(readRows(run).length, ROWS.length);
  });
}

test('records nothing for a run that has ended', (t) => {
  const run = makeRun(t);

  writeRunState(run.dataDir, run.sessionId, { ...run.state, endedAt: TIME, endReason: 'off' });

  assert.deepEqual(recordVerdict(getInput(run, 'DONE\nAPPROVE')), {
    kind: 'none',
    why: 'the session has no active afk run',
  });
  assert.equal(readRows(run).length, ROWS.length);
});

test('records nothing for a session without a run or without a data dir', (t) => {
  const run = makeRun(t);
  const stdinText = JSON.stringify({
    session_id: 'other',
    agent_id: 'a1',
    last_assistant_message: 'DONE\nAPPROVE',
  });

  assert.deepEqual(
    [
      recordVerdict({ stdinText, dataDir: run.dataDir, time: TIME }).kind,
      recordVerdict({ ...getInput(run, 'DONE\nAPPROVE'), dataDir: undefined }).kind,
      recordVerdict({ stdinText: 'not json', dataDir: run.dataDir, time: TIME }).kind,
    ],
    ['none', 'none', 'none'],
  );
  assert.equal(readRows(run).length, ROWS.length);
});

// A run whose record holds ROWS as rows 1 to 5: agent a1 read F2's diff
// after the judge row of hash "read", and a later judge row followed.
function makeRun(t: TestContext): AfkRun {
  const run = makeAfkRun(t);
  const rows = ROWS.map((row, index) => JSON.stringify({ n: index + 1, time: TIME, ...row }));

  writeFileSync(join(run.state.runDirectory, 'record.jsonl'), `${ rows.join('\n') }\n`);

  return run;
}

// The rows of a diff written for review, its hash the item's id, and of agent a2's Read of it.
function judge(item: string) {
  return { kind: 'judge', item, diff: `/d/${ item }.diff`, hash: item } as const;
}

function read(item: string) {
  return { kind: 'judge-agent', item, agentId: 'a2' } as const;
}

function appendRows(
  run: AfkRun, rows: readonly ReturnType<typeof judge | typeof read>[],
): void {
  for (const row of rows) {
    appendRunRow(run.state.runDirectory, row, TIME);
  }
}

// A message sent to the reviewer, as its transcript holds it.
function asked(text: string) {
  return { type: 'user', message: { role: 'user', content: text } } as const;
}

// A message that reached the reviewer while it worked, as its transcript holds it.
function queued(prompt: string, kind: string) {
  return { type: 'attachment', attachment: { type: 'queued_command', prompt, origin: { kind } } };
}

function writeTranscript(run: AfkRun, lines: readonly object[]): string {
  const path = join(run.state.runDirectory, 'agent-a2.jsonl');

  writeFileSync(path, lines.map((line) => `${ JSON.stringify(line) }\n`).join(''));

  return path;
}

function getInput(
  run: AfkRun, message: string,
  { agentId = 'a1', task }: { readonly agentId?: string; readonly task?: string } = {},
) {
  return {
    stdinText: JSON.stringify({
      session_id: run.sessionId,
      agent_id: agentId,
      agent_type: 'orchestra:diff-reviewer',
      last_assistant_message: message,
      agent_transcript_path: task,
    }),
    dataDir: run.dataDir,
    time: TIME,
  };
}

function readRows(run: AfkRun): readonly unknown[] {
  return readFileSync(join(run.state.runDirectory, 'record.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line): unknown => JSON.parse(line));
}
