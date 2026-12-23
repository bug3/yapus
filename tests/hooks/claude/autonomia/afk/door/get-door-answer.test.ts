import assert from 'node:assert/strict';
import {
  closeSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  guardReasons,
} from '../../../../../../hooks/claude/autonomia/afk/guard/bash/guard-reasons.ts';
import {
  toolReasons,
} from '../../../../../../hooks/claude/autonomia/afk/guard/tools/tool-reasons.ts';
import {
  type DoorAnswer,
  getDoorAnswer,
  getInvalidStateAnswer,
} from '../../../../../../hooks/claude/autonomia/afk/door/get-door-answer.ts';
import type {
  DoorEvent,
} from '../../../../../../hooks/claude/autonomia/afk/door/parse-door-call.ts';
import {
  appendRunRow,
} from '../../../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import {
  readRunRows,
} from '../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import type {
  RunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import {
  getRunStatePath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { getGitEnv, runGit } from '../../../../../helpers/run-git.ts';
import { type AfkRun, makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const RUN_SH = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks', 'run.sh');
const ALLOW: DoorAnswer = { kind: 'decision', event: 'PreToolUse', decision: { kind: 'allow' } };
const SILENCE: DoorAnswer = { kind: 'silence' };
const REVIEWER = 'orchestra:diff-reviewer';
const SECOND_MS = 1000;
const PAST_DEADLINE = 'the run\'s time limit has passed; end your turn, and the run ends with its '
  + 'report';
// ANTHROPIC_API_KEY=sk-test node bench.js as the door's rows hold it.
const MASKED = 'ANTHROPIC_API_KEY=*** node bench.js';
// The fields of a row that hold its number and time.
const NUMBERING = ['n', 'time'];

interface Fixture {
  readonly afkRun: AfkRun;
  readonly root: string;
  // The door's answer at the ISO time, by default the run's start.
  readonly ask: (fields: object, time?: string) => Promise<DoorAnswer>;
}

// A run's repository with a tracked and an untracked file, its state's
// values replaced by the given ones, and a door that answers the run's
// session with a home of its own.
function makeFixture(t: TestContext, dataDir?: string, state: Partial<RunState> = {}): Fixture {
  const afkRun = makeAfkRun(t, { files: [{ path: 'tracked.txt', text: 't\n' }], state });
  const root = realpathSync(afkRun.projectRoot);
  const home = makeTempDir(t);

  writeFileSync(join(root, 'untracked.txt'), 'u\n');

  return {
    afkRun,
    root,
    ask: (fields, time = afkRun.state.startedAt) => getDoorAnswer({
      stdinText: JSON.stringify({
        hook_event_name: 'PreToolUse',
        session_id: afkRun.sessionId,
        cwd: root,
        permission_mode: 'default',
        tool_input: {},
        ...fields,
      }),
      pluginDataDir: afkRun.pluginDataDir,
      dataDir: dataDir ?? afkRun.dataDir,
      home,
      env: getGitEnv(process.env),
      platform: process.platform,
      time,
    }),
  };
}

function deny(reason: string, event: DoorEvent = 'PreToolUse'): DoorAnswer {
  return { kind: 'decision', event, decision: { kind: 'deny', reason } };
}

// The rows of the run's record without their number and time, for comparing
// what a call wrote.
function readRows(afkRun: AfkRun): readonly Readonly<Record<string, unknown>>[] {
  return readRunRows(afkRun.state.runDirectory).map(({ fields }) => Object.fromEntries(
    Object.entries(fields).filter(([name]) => !NUMBERING.includes(name)),
  ));
}

// Writes the run's finish.json with one command item, F1, whose check is the
// command.
function writeFinishCheck(afkRun: AfkRun, command: string): void {
  const item = { id: 'F1', text: 'the eval passes', check: { kind: 'command', command } };

  writeFileSync(
    join(afkRun.state.runDirectory, 'finish.json'),
    JSON.stringify({ items: [item], fences: [] }),
  );
}

function getRecordLine(afkRun: AfkRun): string {
  return `bash ${ RUN_SH } claude/autonomia/afk/record ${ afkRun.dataDir } ${ afkRun.sessionId }`;
}

test('refuses a question after its question row, naming the row in the decide line', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const answer = await ask({
    tool_name: 'AskUserQuestion',
    tool_input: {
      questions: [{
        question: 'Which store?',
        header: 'Store',
        options: [{ label: 'SQLite', description: 'a file' }, { label: 'Postgres' }],
        multiSelect: false,
      }],
    },
  });

  assert.deepEqual(answer, deny('nobody is here to answer; take the first step of the run '
    + 'text\'s decision order that answers it: a step the guard skips or refuses, which you '
    + 'leave to the guard unless it names a retry, a step the agreement or the plan leaves to '
    + 'the person, an item that needs the person\'s own act or a finish line out of reach after '
    + 'repair, each of these three asked on its finish items with `record ask` or, with none, '
    + 'recorded as left to the person, the agreement, the plan or the project, a precedent '
    + '`record search` finds, your own recommendation; record a decision you take with '
    + `\`${ getRecordLine(afkRun) } decide --question 1 --subject <text> --choice <text> `
    + '--reason <text> --way-back <text>` and that step\'s `--source`, and continue'));
  assert.deepEqual(readRows(afkRun), [
    { kind: 'question', text: 'Which store?', options: ['SQLite', 'Postgres'] },
  ]);
});

test('refuses several questions after a row for each, naming the rows in order', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const answer = await ask({
    tool_name: 'AskUserQuestion',
    tool_input: {
      questions: [
        { question: 'One?', options: [{ label: 'a' }] },
        { question: 'Two?', options: [{ label: 'b' }] },
        { question: 'Three?', options: [] },
      ],
    },
  });

  assert.deepEqual(answer, deny('nobody is here to answer; on each question, take the first '
    + 'step of the run text\'s decision order that answers it: a step the guard skips or '
    + 'refuses, which you leave to the guard unless it names a retry, a step the agreement or '
    + 'the plan leaves to the person, an item that needs the person\'s own act or a finish line '
    + 'out of reach after repair, each of these three asked on its finish items with '
    + '`record ask` or, with none, recorded as left to the person, the agreement, the plan or '
    + 'the project, a precedent `record search` finds, your own recommendation; '
    + `record each decision you take with \`${ getRecordLine(afkRun) } decide --question <n> `
    + '--subject <text> --choice <text> --reason <text> --way-back <text>` and that step\'s '
    + '`--source`, <n> being 1, 2 and 3 in the order of the questions, and continue'));
  assert.deepEqual(readRows(afkRun).map(({ text }) => text), ['One?', 'Two?', 'Three?']);
});

test('records a question with no question field as its input', async (t) => {
  const { afkRun, ask } = makeFixture(t);

  await ask({ tool_name: 'AskUserQuestion', tool_input: { prompt: 'x' } });

  assert.deepEqual(readRows(afkRun), [{ kind: 'question', text: '{"prompt":"x"}', options: [] }]);
});

test('refuses EnterPlanMode', async (t) => {
  const { ask } = makeFixture(t);

  assert.deepEqual(
    await ask({ tool_name: 'EnterPlanMode' }),
    deny('a run does not enter plan mode; plan in a file and go on'),
  );
});

test(
  'refuses ExitPlanMode naming the person\'s switch, in plan mode and in any other',
  async (t) => {
    const { ask } = makeFixture(t);
    const reason = 'the person switched this session to plan mode; write the plan to a file and '
      + 'end your turn';

    assert.deepEqual(
      [
        await ask({ tool_name: 'ExitPlanMode', permission_mode: 'plan' }),
        await ask({ tool_name: 'ExitPlanMode', permission_mode: 'auto' }),
      ],
      [deny(reason), deny(reason)],
    );
  },
);

test('pauses in plan mode: a question and a push get no answer and no row', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const answers = [
    await ask({
      tool_name: 'AskUserQuestion',
      permission_mode: 'plan',
      tool_input: { questions: [] },
    }),
    await ask({ tool_name: 'Bash', permission_mode: 'plan', tool_input: { command: 'git push' } }),
  ];

  assert.deepEqual([answers, readRows(afkRun)], [[SILENCE, SILENCE], []]);
});

test('allows a subagent\'s handback', async (t) => {
  const { ask } = makeFixture(t);

  assert.deepEqual(await ask({ tool_name: 'SubagentHandback', agent_id: 'a1' }), ALLOW);
});

test('allows a judge launch of the reviewer and writes no row', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const answer = await ask({
    tool_name: 'Agent',
    tool_input: { subagent_type: REVIEWER, description: '[standard] judge F1', prompt: 'p' },
  });

  assert.deepEqual([answer, readRows(afkRun)], [ALLOW, []]);
});

test('allows the reviewer\'s Read of a judge diff once tied to the item by one row', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const judge = join(afkRun.state.runDirectory, 'judge');
  const read = {
    tool_name: 'Read',
    agent_id: 'a1',
    agent_type: REVIEWER,
    tool_input: { file_path: join(judge, 'F2.diff') },
  };

  mkdirSync(judge);
  writeFileSync(join(judge, 'F2.diff'), 'diff\n');

  assert.deepEqual([await ask(read), await ask(read)], [ALLOW, ALLOW]);
  assert.deepEqual(readRows(afkRun), [{ kind: 'judge-agent', item: 'F2', agentId: 'a1' }]);
});

test('ties the reviewer to an item again when it reads another item between', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const judge = join(afkRun.state.runDirectory, 'judge');
  const readOf = (item: string) => ({
    tool_name: 'Read',
    agent_id: 'a1',
    agent_type: REVIEWER,
    tool_input: { file_path: join(judge, `${ item }.diff`) },
  });

  mkdirSync(judge);
  writeFileSync(join(judge, 'F1.diff'), '1\n');
  writeFileSync(join(judge, 'F2.diff'), '2\n');
  await ask(readOf('F1'));
  await ask(readOf('F2'));
  await ask(readOf('F1'));

  assert.deepEqual(readRows(afkRun).map(({ item }) => item), ['F1', 'F2', 'F1']);
});

test('ties a reviewer sent back after its verdict to the item again, by one row', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const { runDirectory } = afkRun.state;
  const judge = join(runDirectory, 'judge');
  const read = {
    tool_name: 'Read',
    agent_id: 'a1',
    agent_type: REVIEWER,
    tool_input: { file_path: join(judge, 'F2.diff') },
  };
  const verdict = {
    kind: 'verdict', item: 'F2', verdict: 'REWORK', hash: 'h1', agentId: 'a1',
  } as const;

  mkdirSync(judge);
  writeFileSync(join(judge, 'F2.diff'), 'diff\n');
  await ask(read);
  appendRunRow(runDirectory, verdict, '2026-01-01T00:00:00.000Z');
  await ask(read);
  await ask(read);

  assert.deepEqual(readRows(afkRun).map(({ kind }) => kind), [
    'judge-agent', 'verdict', 'judge-agent',
  ]);
});

test('ties a reviewer sent back without a verdict again when it reads a later diff', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const { runDirectory } = afkRun.state;
  const judge = join(runDirectory, 'judge');
  const readFrom = (offset: number) => ({
    tool_name: 'Read',
    agent_id: 'a1',
    agent_type: REVIEWER,
    tool_input: { file_path: join(judge, 'F2.diff'), offset },
  });
  const judged = { kind: 'judge', item: 'F2', diff: 'F2.diff', hash: 'h2' } as const;

  mkdirSync(judge);
  writeFileSync(join(judge, 'F2.diff'), 'diff\n');
  await ask(readFrom(1));
  appendRunRow(runDirectory, judged, '2026-01-01T00:00:00.000Z');
  // The next part of a diff that changed while it was read ties nothing.
  await ask(readFrom(400));
  assert.deepEqual(readRows(afkRun).map(({ kind }) => kind), ['judge-agent', 'judge']);

  await ask(readFrom(1));
  await ask(readFrom(400));
  assert.deepEqual(readRows(afkRun).map(({ kind }) => kind), [
    'judge-agent', 'judge', 'judge-agent',
  ]);
});

test('ties a reviewer sent back after its verdict to a later diff from its top', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const { runDirectory } = afkRun.state;
  const judge = join(runDirectory, 'judge');
  const readFrom = (offset: number) => ({
    tool_name: 'Read',
    agent_id: 'a1',
    agent_type: REVIEWER,
    tool_input: { file_path: join(judge, 'F2.diff'), offset },
  });
  const verdict = {
    kind: 'verdict', item: 'F2', verdict: 'REWORK', hash: 'h1', agentId: 'a1',
  } as const;
  const judged = { kind: 'judge', item: 'F2', diff: 'F2.diff', hash: 'h2' } as const;

  mkdirSync(judge);
  writeFileSync(join(judge, 'F2.diff'), 'diff\n');
  await ask(readFrom(1));
  appendRunRow(runDirectory, verdict, '2026-01-01T00:00:00.000Z');
  appendRunRow(runDirectory, judged, '2026-01-01T00:01:00.000Z');
  // Its verdict on the later diff must not count on a part of it alone.
  await ask(readFrom(400));
  assert.deepEqual(readRows(afkRun).map(({ kind }) => kind), ['judge-agent', 'verdict', 'judge']);

  await ask(readFrom(1));
  await ask(readFrom(400));
  assert.deepEqual(readRows(afkRun).map(({ kind }) => kind), [
    'judge-agent', 'verdict', 'judge', 'judge-agent',
  ]);
});

test('ties the reviewer to a review of the finish list by its id R<n>', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const judge = join(afkRun.state.runDirectory, 'judge');
  const readOf = (id: string) => ({
    tool_name: 'Read',
    agent_id: id === 'R0' ? 'a1' : 'a2',
    agent_type: REVIEWER,
    tool_input: { file_path: join(judge, `${ id }.diff`) },
  });

  mkdirSync(judge);
  writeFileSync(join(judge, 'R0.diff'), '0\n');
  writeFileSync(join(judge, 'R1.diff'), '1\n');
  writeFileSync(join(judge, 'R01.diff'), '1\n');

  assert.deepEqual(
    [await ask(readOf('R0')), await ask(readOf('R1')), await ask(readOf('R01'))],
    [ALLOW, ALLOW, ALLOW],
  );
  assert.deepEqual(readRows(afkRun), [
    { kind: 'judge-agent', item: 'R0', agentId: 'a1' },
    { kind: 'judge-agent', item: 'R1', agentId: 'a2' },
  ]);
});

test('ties the reviewer to a direction review by its id D<n>', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const judge = join(afkRun.state.runDirectory, 'judge');
  const readOf = (id: string) => ({
    tool_name: 'Read',
    agent_id: 'a1',
    agent_type: REVIEWER,
    tool_input: { file_path: join(judge, `${ id }.diff`) },
  });

  mkdirSync(judge);

  for (const id of ['D1', 'D0', 'D01']) {
    writeFileSync(join(judge, `${ id }.diff`), `${ id }\n`);
  }

  assert.deepEqual(
    [await ask(readOf('D1')), await ask(readOf('D0')), await ask(readOf('D01'))],
    [ALLOW, ALLOW, ALLOW],
  );
  assert.deepEqual(readRows(afkRun), [{ kind: 'judge-agent', item: 'D1', agentId: 'a1' }]);
});

test('writes no judge-agent row for another agent\'s Read or another file', async (t) => {
  const { afkRun, ask, root } = makeFixture(t);
  const judge = join(afkRun.state.runDirectory, 'judge');

  mkdirSync(judge);
  writeFileSync(join(judge, 'F1.diff'), '1\n');
  writeFileSync(join(judge, 'notes.txt'), 'n\n');
  const answers = [
    await ask({
      tool_name: 'Read',
      agent_id: 'a1',
      agent_type: 'orchestra:reader',
      tool_input: { file_path: join(judge, 'F1.diff') },
    }),
    await ask({
      tool_name: 'Read',
      agent_id: 'a2',
      agent_type: REVIEWER,
      tool_input: { file_path: join(judge, 'notes.txt') },
    }),
    await ask({
      tool_name: 'Read',
      agent_id: 'a3',
      agent_type: REVIEWER,
      tool_input: { file_path: join(root, 'F1.diff') },
    }),
  ];

  assert.deepEqual([answers, readRows(afkRun)], [[ALLOW, ALLOW, ALLOW], []]);
});

test('refuses a push with the guard\'s reason and the skip row it can be held on', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const reason = guardReasons.skip(guardReasons.others.gitPush);

  assert.deepEqual(
    await ask({ tool_name: 'Bash', tool_input: { command: 'git push origin main' } }),
    deny(`${ reason }; recorded as row 1`),
  );
  assert.deepEqual(readRows(afkRun), [
    { kind: 'skip', guard: 'others', command: 'git push origin main', reason },
  ]);
});

test('records the whole Bash line of a skip exactly as it was called', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const command = 'npm test  &&  git push origin main # then done';

  await ask({ tool_name: 'Bash', tool_input: { command } });

  assert.deepEqual(readRows(afkRun).map((row) => row.command), [command]);
});

test('refuses an MCP purchase as money with its skip row', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const reason = guardReasons.skip(toolReasons.mcp.money);

  assert.deepEqual(
    await ask({ tool_name: 'mcp__shop__purchase_item', tool_input: { id: 3 } }),
    deny(`${ reason }; recorded as row 1`),
  );
  assert.deepEqual(readRows(afkRun), [
    { kind: 'skip', guard: 'money', command: 'mcp__shop__purchase_item {"id":3}', reason },
  ]);
});

test('runs the first API step after its api-step row and skips the next as money', async (t) => {
  const { afkRun, ask } = makeFixture(t, undefined, { apiSteps: 1 });
  const first = 'ANTHROPIC_API_KEY=sk-test  node bench.js # first';
  const second = 'ANTHROPIC_API_KEY=sk-test node bench.js';
  const reason = guardReasons.skip(guardReasons.money.apiKey);

  assert.deepEqual(
    [
      await ask({ tool_name: 'Bash', tool_input: { command: first } }),
      await ask({ tool_name: 'Bash', tool_input: { command: second } }),
    ],
    [ALLOW, deny(`${ reason }; recorded as row 2`)],
  );
  assert.deepEqual(readRows(afkRun), [
    { kind: 'api-step', command: 'ANTHROPIC_API_KEY=***  node bench.js # first' },
    { kind: 'skip', guard: 'money', command: 'ANTHROPIC_API_KEY=*** node bench.js', reason },
  ]);
});

test('allows the permission request of a claimed API step without a second claim', async (t) => {
  const { afkRun, ask } = makeFixture(t, undefined, { apiSteps: 1 });
  const command = 'ANTHROPIC_API_KEY=sk-test node bench.js';
  const call = { tool_name: 'Bash', tool_input: { command } };
  const event = 'PermissionRequest';

  assert.deepEqual(
    [await ask(call), await ask({ ...call, hook_event_name: event })],
    [ALLOW, { kind: 'decision', event, decision: { kind: 'allow' } }],
  );
  assert.deepEqual(readRows(afkRun), [{ kind: 'api-step', command: MASKED }]);
});

test('skips as money the permission request of a key command no API step holds', async (t) => {
  const { afkRun, ask } = makeFixture(t, undefined, { apiSteps: 1 });
  const command = 'ANTHROPIC_API_KEY=sk-test node bench.js';
  const event = 'PermissionRequest';
  const reason = guardReasons.skip(guardReasons.money.apiKey);

  assert.deepEqual(
    await ask({ hook_event_name: event, tool_name: 'Bash', tool_input: { command } }),
    deny(`${ reason }; recorded as row 1`, event),
  );
  assert.deepEqual(readRows(afkRun), [{ kind: 'skip', guard: 'money', command: MASKED, reason }]);
});

test('skips as money a command that names an API key in a run with no API steps', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const command = 'ANTHROPIC_API_KEY=sk-test node bench.js';
  const call = { tool_name: 'Bash', tool_input: { command } };
  const event = 'PermissionRequest';
  const reason = guardReasons.skip(guardReasons.money.apiKey);
  const skip = { kind: 'skip', guard: 'money', command: MASKED, reason };

  // An api-step row that holds the command lets its permission request pass
  // in a run with API steps; with none the door reads no row, so the row
  // changes neither answer.
  appendRunRow(
    afkRun.state.runDirectory,
    { kind: 'api-step', command: MASKED },
    afkRun.state.startedAt,
  );

  assert.deepEqual(
    [await ask(call), await ask({ ...call, hook_event_name: event })],
    [deny(`${ reason }; recorded as row 2`), deny(`${ reason }; recorded as row 3`, event)],
  );
  assert.deepEqual(readRows(afkRun), [{ kind: 'api-step', command: MASKED }, skip, skip]);
});

test('backs up an untracked file before the API step that overwrites it', async (t) => {
  const { afkRun, ask, root } = makeFixture(t, undefined, { apiSteps: 1 });
  const command = 'ANTHROPIC_API_KEY=sk-test node bench.js > untracked.txt';
  const path = join(root, 'untracked.txt');
  const copy = join(afkRun.state.runDirectory, 'backups', path);

  assert.deepEqual(await ask({ tool_name: 'Bash', tool_input: { command } }), ALLOW);
  assert.deepEqual(readRows(afkRun), [
    { kind: 'backup', original: path, copy, bytes: 2 },
    { kind: 'api-step', command: 'ANTHROPIC_API_KEY=*** node bench.js > untracked.txt' },
  ]);
});

test('skips as money a key command whose last API step another call took first', async (t) => {
  const { afkRun, ask, root } = makeFixture(t, undefined, { apiSteps: 1 });
  const command = 'ANTHROPIC_API_KEY=sk-test node bench.js > untracked.txt';
  const masked = 'ANTHROPIC_API_KEY=*** node bench.js > untracked.txt';
  const other = { n: 1, time: afkRun.state.startedAt, kind: 'api-step', command: 'other' };
  const record = join(afkRun.state.runDirectory, 'record.jsonl');
  const claimed = join(makeTempDir(t), 'claimed');
  const monitor = join(makeTempDir(t), 'monitor.sh');
  const path = join(root, 'untracked.txt');
  const copy = join(afkRun.state.runDirectory, 'backups', path);
  const reason = guardReasons.skip(guardReasons.money.apiKey);

  // The guard's git ls-files of the redirect's file runs the repository's
  // fsmonitor once the door has counted the steps left and before it claims
  // one, so the monitor stands in for another call that takes the last step
  // between the two; mkdir lets only its first run write the row, and its
  // failure has git read the files as with no monitor.
  const append = `printf '%s\\n' '${ JSON.stringify(other) }' >> '${ record }'`;
  const script = ['#!/bin/sh', `mkdir '${ claimed }' 2>/dev/null && ${ append }`, 'exit 1'];

  writeFileSync(monitor, `${ script.join('\n') }\n`, { mode: 0o755 });
  runGit(['config', 'core.fsmonitor', monitor], root);

  assert.deepEqual(
    await ask({ tool_name: 'Bash', tool_input: { command } }),
    deny(`${ reason }; recorded as row 3`),
  );
  assert.deepEqual(readRows(afkRun), [
    { kind: 'api-step', command: 'other' },
    { kind: 'backup', original: path, copy, bytes: 2 },
    { kind: 'skip', guard: 'money', command: masked, reason },
  ]);
});

test('skips as money, taking no API step, a nested claude session with a key', async (t) => {
  const { afkRun, ask } = makeFixture(t, undefined, { apiSteps: 3 });
  const command = 'ANTHROPIC_API_KEY=sk-test claude -p "review it"';
  const masked = 'ANTHROPIC_API_KEY=*** claude -p "review it"';
  const reason = guardReasons.skip(guardReasons.money.apiKey);

  assert.deepEqual(
    await ask({ tool_name: 'Bash', tool_input: { command } }),
    deny(`${ reason }; recorded as row 1`),
  );
  assert.deepEqual(readRows(afkRun), [{ kind: 'skip', guard: 'money', command: masked, reason }]);
});

test('skips as money, taking no API step, a finish item\'s check that names a key', async (t) => {
  const { afkRun, ask } = makeFixture(t, undefined, { apiSteps: 1 });
  const command = 'ANTHROPIC_API_KEY=sk-test node eval.js';
  const reason = guardReasons.skip(guardReasons.money.apiKey);

  writeFinishCheck(afkRun, command);

  assert.deepEqual(
    await ask({ tool_name: 'Bash', tool_input: { command } }),
    deny(`${ reason }; recorded as row 1`),
  );
  assert.deepEqual(readRows(afkRun), [
    { kind: 'skip', guard: 'money', command: 'ANTHROPIC_API_KEY=*** node eval.js', reason },
  ]);
});

test('takes an API step for a key command that is no finish item\'s check', async (t) => {
  const { afkRun, ask } = makeFixture(t, undefined, { apiSteps: 1 });
  const command = 'ANTHROPIC_API_KEY=sk-test node bench.js';

  writeFinishCheck(afkRun, 'ANTHROPIC_API_KEY=sk-test node eval.js');

  assert.deepEqual(await ask({ tool_name: 'Bash', tool_input: { command } }), ALLOW);
  assert.deepEqual(readRows(afkRun), [{ kind: 'api-step', command: MASKED }]);
});

test(
  'masks the key value in the api-step row and the money skip row of a key command',
  async (t) => {
    const { afkRun, ask } = makeFixture(t, undefined, { apiSteps: 1 });
    const call = {
      tool_name: 'Bash',
      tool_input: { command: 'ANTHROPIC_API_KEY=sk-1 node a.js' },
    };
    const masked = 'ANTHROPIC_API_KEY=*** node a.js';
    const reason = guardReasons.skip(guardReasons.money.apiKey);

    await ask(call);
    await ask(call);

    assert.deepEqual(readRows(afkRun), [
      { kind: 'api-step', command: masked },
      { kind: 'skip', guard: 'money', command: masked, reason },
    ]);
  },
);

test(
  'masks the api-step row a call claimed and allows that call\'s permission request',
  async (t) => {
    const { afkRun, ask } = makeFixture(t, undefined, { apiSteps: 1 });
    const call = { tool_name: 'Bash', tool_input: { command: 'node a.js --api-key sk-1' } };
    const event = 'PermissionRequest';

    assert.deepEqual(
      [await ask(call), await ask({ ...call, hook_event_name: event })],
      [ALLOW, { kind: 'decision', event, decision: { kind: 'allow' } }],
    );
    assert.deepEqual(readRows(afkRun), [{ kind: 'api-step', command: 'node a.js --api-key ***' }]);
  },
);

test('refuses a path it cannot tell with the retry and a refuse row, naming no row', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const reason = guardReasons.notLiteral('$X');

  const answer = await ask({ tool_name: 'Bash', tool_input: { command: 'rm "$X"' } });

  assert.deepEqual(answer, deny(reason));
  assert.deepEqual(readRows(afkRun), [
    { kind: 'refuse', guard: 'no-backup', cause: 'not-literal', command: 'rm "$X"', reason },
  ]);
});

test('backs up an untracked file before a Write over it and allows the Write', async (t) => {
  const { afkRun, ask, root } = makeFixture(t);
  const path = join(root, 'untracked.txt');
  const copy = join(afkRun.state.runDirectory, 'backups', path);

  const answer = await ask({ tool_name: 'Write', tool_input: { file_path: path, content: 'x' } });

  assert.deepEqual(answer, ALLOW);
  assert.deepEqual(readRows(afkRun), [{ kind: 'backup', original: path, copy, bytes: 2 }]);
  assert.equal(readFileSync(copy, 'utf8'), 'u\n');
});

test('refuses a Write whose copy passes 100 MB, naming the size row', async (t) => {
  const { afkRun, ask, root } = makeFixture(t);
  const path = join(root, 'large.bin');
  const descriptor = openSync(path, 'w');
  const reason = guardReasons.skip(toolReasons.size(101, 100));

  ftruncateSync(descriptor, 100 * 1000 * 1000 + 1);
  closeSync(descriptor);

  assert.deepEqual(
    await ask({ tool_name: 'Write', tool_input: { file_path: path, content: 'x' } }),
    deny(`${ reason }; recorded as row 1`),
  );
  assert.deepEqual(readRows(afkRun), [
    { kind: 'refuse', guard: 'no-backup', cause: 'size', command: `Write ${ path }`, reason },
  ]);
});

test('allows a tracked file\'s Write, a Read and a plain command with no row', async (t) => {
  const { afkRun, ask, root } = makeFixture(t);
  const tracked = join(root, 'tracked.txt');
  const answers = [
    await ask({ tool_name: 'Write', tool_input: { file_path: tracked, content: 'x' } }),
    await ask({ tool_name: 'Read', tool_input: { file_path: tracked } }),
    await ask({ tool_name: 'Bash', tool_input: { command: 'git status' } }),
  ];

  assert.deepEqual([answers, readRows(afkRun)], [[ALLOW, ALLOW, ALLOW], []]);
});

test('refuses writes, deletes and links into the plugin data dir and state dir', async (t) => {
  const plugins = join(realpathSync(makeTempDir(t)), 'plugins');
  const pluginDataDir = join(plugins, 'data', 'autonomia-inline');
  const states = join(realpathSync(makeTempDir(t)), 'state');
  const dataDir = join(states, 'inline');
  const marker = join(pluginDataDir, 'afk-active');
  const mode = join(dataDir, 'mode');
  const { afkRun, ask, root } = makeFixture(t, dataDir, { pluginDataDir });
  const bash = async (command: string): Promise<DoorAnswer> => ask({
    tool_name: 'Bash',
    tool_input: { command },
  });
  const write = async (path: string): Promise<DoorAnswer> => ask({
    tool_name: 'Write',
    tool_input: { file_path: path, content: 'x' },
  });

  mkdirSync(pluginDataDir, { recursive: true });
  writeFileSync(marker, '');
  writeRunState(dataDir, afkRun.sessionId, afkRun.state);
  mkdirSync(dirname(mode), { recursive: true });
  writeFileSync(mode, 'off\n');
  symlinkSync(pluginDataDir, join(root, 'data-link'));
  symlinkSync(dataDir, join(root, 'state-link'));

  assert.deepEqual([
    await write(marker),
    await bash(`rm ${ marker }`),
    await bash(`rm -rf ${ plugins }`),
    await bash(`echo x > ${ join('data-link', 'afk-active') }`),
    await write(mode),
    await bash(`rm ${ mode }`),
    await bash(`rm -rf ${ states }`),
    await bash(`echo x > ${ join('state-link', 'mode') }`),
  ], [
    deny(guardReasons.runFile(marker)),
    deny(guardReasons.runFile(marker)),
    deny(guardReasons.runFile(plugins)),
    deny(guardReasons.runFile(marker)),
    deny(guardReasons.runFile(mode)),
    deny(guardReasons.runFile(mode)),
    deny(guardReasons.runFile(states)),
    deny(guardReasons.runFile(mode)),
  ]);
  assert.equal(readRows(afkRun).length, 8);
});

test('fails on a run state without its plugin data directory', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const path = getRunStatePath(afkRun.dataDir, afkRun.sessionId);
  const rest = Object.entries(afkRun.state).filter(([name]) => name !== 'pluginDataDir');
  const detail = `${ path } is not a run state; the afk door cannot answer this call`;

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(Object.fromEntries(rest)));

  assert.deepEqual(
    await ask({
      tool_name: 'Write',
      tool_input: { file_path: join(afkRun.pluginDataDir, 'probe') },
    }),
    { kind: 'failure', detail },
  );
});

test('gives a permission prompt the same answers in its own event', async (t) => {
  const { ask } = makeFixture(t);
  const event = 'PermissionRequest';
  const bash = { hook_event_name: event, tool_name: 'Bash' };

  assert.deepEqual(
    [
      await ask({ ...bash, tool_input: { command: 'git status' } }),
      await ask({ ...bash, tool_input: { command: 'git push' } }),
    ],
    [
      { kind: 'decision', event, decision: { kind: 'allow' } },
      deny(`${ guardReasons.skip(guardReasons.others.gitPush) }; recorded as row 1`, event),
    ],
  );
});

test('answers a call one second before the deadline as before', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const time = new Date(Date.parse(afkRun.state.deadline) - SECOND_MS).toISOString();

  assert.deepEqual(
    await ask({ tool_name: 'Bash', tool_input: { command: 'git status' } }, time),
    ALLOW,
  );
});

test('refuses every call one second past the deadline in each mode it answers in', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const time = new Date(Date.parse(afkRun.state.deadline) + SECOND_MS).toISOString();
  const modes = ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'];
  const calls = [
    { tool_name: 'Bash', tool_input: { command: 'git status' } },
    { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Q?' }] } },
    { tool_name: 'EnterPlanMode' },
    { tool_name: 'Read', tool_input: { file_path: 'a.txt' } },
  ];
  const answers = await Promise.all(modes.flatMap((mode) => calls.map(async (call) => ask(
    { ...call, permission_mode: mode },
    time,
  ))));

  assert.deepEqual(
    [answers, readRows(afkRun)],
    [Array.from({ length: modes.length * calls.length }, () => deny(PAST_DEADLINE)), []],
  );
});

test('lets a subagent hand back past the deadline and refuses its other calls', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const time = new Date(Date.parse(afkRun.state.deadline) + SECOND_MS).toISOString();
  const subagent = { agent_id: 'a1', agent_type: 'general-purpose' };

  assert.deepEqual(
    [
      await ask({ ...subagent, tool_name: 'SubagentHandback' }, time),
      await ask({ ...subagent, tool_name: 'Bash', tool_input: { command: 'git status' } }, time),
    ],
    [ALLOW, deny(PAST_DEADLINE)],
  );
});

test('refuses a permission prompt past the deadline in its own event', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const time = new Date(Date.parse(afkRun.state.deadline) + SECOND_MS).toISOString();
  const event = 'PermissionRequest';

  assert.deepEqual(
    await ask({ hook_event_name: event, tool_name: 'Bash', tool_input: { command: 'ls' } }, time),
    deny(PAST_DEADLINE, event),
  );
});

test('keeps the pause of plan mode past the deadline', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const time = new Date(Date.parse(afkRun.state.deadline) + SECOND_MS).toISOString();
  const plan = { permission_mode: 'plan' };

  assert.deepEqual(
    [
      await ask({ ...plan, tool_name: 'Bash', tool_input: { command: 'git push' } }, time),
      await ask({ ...plan, tool_name: 'ExitPlanMode' }, time),
    ],
    [
      SILENCE,
      deny('the person switched this session to plan mode; write the plan to a file and '
        + 'end your turn'),
    ],
  );
});

test('is silent with no data dir, no run and an ended run', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const noData = makeFixture(t, '').ask;
  const noRun = makeFixture(t, makeTempDir(t)).ask;
  const push = { tool_name: 'Bash', tool_input: { command: 'git push' } };
  const before = [await noData(push), await noRun(push)];

  writeRunState(afkRun.dataDir, afkRun.sessionId, {
    ...afkRun.state,
    endedAt: afkRun.state.startedAt,
    endReason: 'off',
  });

  const ended = await ask(push);

  assert.deepEqual([...before, ended, readRows(afkRun)], [SILENCE, SILENCE, SILENCE, []]);
});

test('refuses a call with no state directory while the marker says a run is active', async (t) => {
  const { afkRun, ask } = makeFixture(t, '');
  const marker = join(afkRun.pluginDataDir, 'afk-active');

  writeFileSync(marker, '');

  assert.deepEqual(
    await ask({ tool_name: 'Bash', tool_input: { command: 'ls' } }),
    deny(`an /afk run is active on this machine (${ marker }), and the afk door cannot find `
      + 'the state directory of its runs: no state directory: CLAUDE_PLUGIN_DATA or HOME '
      + 'is not set; no guard can judge this call, so it is refused until the person fixes '
      + 'that'),
  );
});

test('refuses a call with an invalid state directory while a run is active', (t) => {
  const pluginDataDir = makeTempDir(t);
  const marker = join(pluginDataDir, 'afk-active');
  const stdinText = JSON.stringify({
    hook_event_name: 'PermissionRequest',
    session_id: 's1',
    tool_name: 'Bash',
    tool_input: { command: 'ls' },
  });

  writeFileSync(marker, '');

  assert.deepEqual(
    getInvalidStateAnswer({ stdinText, pluginDataDir }, 'why'),
    deny(`an /afk run is active on this machine (${ marker }), and the afk door cannot find `
      + 'the state directory of its runs: why; no guard can judge this call, so it is refused '
      + 'until the person fixes that', 'PermissionRequest'),
  );
});

test('fails with why for an invalid state directory when no run is active', (t) => {
  const stdinText = JSON.stringify({
    hook_event_name: 'PreToolUse',
    session_id: 's1',
    tool_name: 'Bash',
    tool_input: { command: 'ls' },
  });

  assert.deepEqual(
    getInvalidStateAnswer({ stdinText, pluginDataDir: makeTempDir(t) }, 'why'),
    { kind: 'failure', detail: 'why' },
  );
});

test('fails naming the state file when the state is not a run state', async (t) => {
  const { afkRun, ask } = makeFixture(t);
  const path = getRunStatePath(afkRun.dataDir, afkRun.sessionId);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '{}');

  assert.deepEqual(await ask({ tool_name: 'Bash', tool_input: { command: 'ls' } }), {
    kind: 'failure',
    detail: `${ path } is not a run state; the afk door cannot answer this call`,
  });
});

test('fails on stdin that is no tool call of the door\'s events', async (t) => {
  const { ask } = makeFixture(t);
  const failure = {
    kind: 'failure',
    detail: 'stdin is not a PreToolUse or PermissionRequest call with session_id and tool_name',
  };

  assert.deepEqual(
    [await ask({ hook_event_name: 'Stop', tool_name: 'Bash' }), await ask({ tool_name: '' })],
    [failure, failure],
  );
});

test(
  'backs up a file of the work root for a Bash call with no cwd in a two-root run',
  async (t) => {
    const afkRun = makeAfkRun(t, {
      files: [{ path: 'tracked.txt', text: 't\n' }],
      worktreeBranch: 'work',
    });
    const path = join(realpathSync(afkRun.workRoot), 'notes.txt');
    const copy = join(afkRun.state.runDirectory, 'backups', path);

    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'n\n');

    const answer = await getDoorAnswer({
      stdinText: JSON.stringify({
        hook_event_name: 'PreToolUse',
        session_id: afkRun.sessionId,
        permission_mode: 'default',
        tool_name: 'Bash',
        tool_input: { command: 'rm notes.txt' },
      }),
      pluginDataDir: afkRun.pluginDataDir,
      dataDir: afkRun.dataDir,
      home: makeTempDir(t),
      env: getGitEnv(process.env),
      platform: process.platform,
      time: afkRun.state.startedAt,
    });

    assert.deepEqual(answer, ALLOW);
    assert.deepEqual(readRows(afkRun), [{ kind: 'backup', original: path, copy, bytes: 2 }]);
    assert.equal(readFileSync(copy, 'utf8'), 'n\n');
  },
);
