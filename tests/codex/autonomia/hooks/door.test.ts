import assert from 'node:assert/strict';
import { existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { afkPlaces, holdMarker } from '../../../../hooks/codex/autonomia/afk/afk-places.ts';
import { answerDoor } from '../../../../hooks/codex/autonomia/afk/door/answer-door.ts';
import { toDoorCalls } from '../../../../hooks/codex/autonomia/afk/door/to-door-calls.ts';
import type { Hook } from '../../../../hooks/codex/session/read-hook.ts';
import type { Fields } from '../../../../hooks/shared/files/read-record.ts';
import { formatRunCommand } from '../../../../hooks/shared/shell/format-run-command.ts';
import { doorReasons } from '../../../../hooks/claude/autonomia/afk/door/door-reasons.ts';
import { guardReasons } from '../../../../hooks/claude/autonomia/afk/guard/bash/guard-reasons.ts';
import { writeRunState } from '../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { readRunRows } from '../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import { makeAfkRun } from '../../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { writeReview } from './helpers/write-review.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';

const TRACKED = 'tracked.txt';
const QUESTION_INPUT = { questions: [{ question: 'Which way?', options: [{ label: 'A' }] }] };

// A Codex session with an active afk run of its own: Claude Code's run state
// in Codex's state directory, naming it as the plugin data directory, the
// marker of the state directory unless left out, and the environment of the
// session's hooks.
interface CodexRun {
  readonly env: NodeJS.ProcessEnv;
  readonly stateDir: string;
  readonly session: string;
  readonly workRoot: string;
  readonly runDirectory: string;
}

function makeCodexRun(
  t: TestContext,
  options: {
    readonly isMarked?: boolean; readonly deadline?: string; readonly endedAt?: string;
  } = {},
): CodexRun {
  const { isMarked = true, endedAt } = options;
  const run = makeAfkRun(t, { files: [{ path: TRACKED, text: 'tracked\n' }] });
  const env = { ...process.env, HOME: run.env.HOME };
  const places = afkPlaces(env);
  const { stateDir } = places;

  writeRunState(stateDir, run.sessionId, {
    ...run.state,
    pluginDataDir: stateDir, deadline: options.deadline ?? run.state.deadline,
    ...endedAt === undefined ? {} : { endedAt, endReason: 'off' },
  });

  if (isMarked) {
    holdMarker(places, new Date().toISOString());
  }

  return {
    env, stateDir, session: run.sessionId, workRoot: run.workRoot,
    runDirectory: run.state.runDirectory,
  };
}

function doorHook(run: CodexRun, event: string, call: Fields): Hook {
  return {
    env: run.env,
    input: { hook_event_name: event, session_id: run.session, cwd: run.workRoot, ...call },
    plugin: 'autonomia',
    version: '2.1.0',
    dependencies: [],
    root: run.workRoot,
    home: run.env.HOME ?? '',
    session: run.session,
    event,
    initial: run.workRoot,
    runtime: run.workRoot,
  };
}

function patch(...lines: readonly string[]): Fields {
  return {
    tool_name: 'apply_patch',
    tool_input: { command: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') },
  };
}

function preToolUse(run: CodexRun, call: Fields): Fields | undefined {
  return answerDoor(doorHook(run, 'PreToolUse', call));
}

function denial(reason: string): Fields {
  return { hookSpecificOutput: {
    hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason,
  } };
}

function reasonOf(answer: Fields | undefined): unknown {
  const output = answer?.hookSpecificOutput;

  return typeof output === 'object' && output !== null && 'permissionDecisionReason' in output
    ? output.permissionDecisionReason : undefined;
}

test('makes a patch one Write of each path it names, resolved against the cwd', () => {
  const input = {
    cwd: '/work', ...patch(
      '*** Add File: new.txt', '+x', '*** Update File: old.txt', '*** Move to: /other/moved.txt',
      '*** Delete File: gone.txt', '*** Update File: new.txt',
    ),
  };
  const calls = toDoorCalls(input);

  assert.deepEqual(calls, {
    kind: 'calls',
    calls: ['/work/new.txt', '/work/old.txt', '/other/moved.txt', '/work/gone.txt']
      .map((path) => ({ ...input, tool_name: 'Write', tool_input: { file_path: path } })),
  });
});

test('reads a patch whose *** lines are all written in the strict forms', () => {
  const input = {
    cwd: '/work', ...patch('*** Update File: a.txt', '*** Move to: b.txt', '@@', '-x', '+y',
      '*** End of File', '*** Delete File: c.txt'),
  };

  assert.deepEqual(toDoorCalls(input), {
    kind: 'calls',
    calls: ['/work/a.txt', '/work/b.txt', '/work/c.txt'].map((path) => ({
      ...input, tool_name: 'Write', tool_input: { file_path: path },
    })),
  });
});

test('calls a patch unreadable when a *** line has a space before or after it', () => {
  const unreadable = { kind: 'unreadable' };

  assert.deepEqual(toDoorCalls(patch('*** Add File: a.txt', '+a', '  *** Update File: b.txt',
    '+b')), unreadable);
  assert.deepEqual(toDoorCalls(patch('*** Add File: a.txt', '+a', '\t*** Update File: b.txt',
    '+b')), unreadable);
  assert.deepEqual(toDoorCalls(patch('*** Update File: b.txt  ', '+b')), unreadable);
  assert.deepEqual(toDoorCalls(patch('*** Add File: a.txt', ' *** End of File')), unreadable);
  assert.deepEqual(toDoorCalls(patch('*** Add File: a.txt', '+a', '\u0085*** Add File: b.txt',
    '+b')), unreadable);
});

test('calls a patch unreadable when a path has a space before or after it', () => {
  const unreadable = { kind: 'unreadable' };

  assert.deepEqual(toDoorCalls(patch('*** Add File:  a.txt ', '+a')), unreadable);
  assert.deepEqual(toDoorCalls(patch('*** Add File:  a.txt', '+a')), unreadable);
  assert.deepEqual(toDoorCalls(patch('*** Update File: a.txt', '*** Move to: b.txt\t')),
    unreadable);
  assert.deepEqual(toDoorCalls(patch('*** Delete File: ')), unreadable);
  assert.deepEqual(toDoorCalls(patch('*** Add File: a.txt\u0085', '+a')), unreadable);
});

test('calls a patch unreadable when a *** line is no form the guard reads', () => {
  const unreadable = { kind: 'unreadable' };

  assert.deepEqual(toDoorCalls(patch('*** Add File: a.txt', '+a', '*** Rename File: b.txt')),
    unreadable);
  assert.deepEqual(toDoorCalls(patch('*** Add File: a.txt', '+a', '*** Delete file: b.txt')),
    unreadable);
});

test('calls a patch unreadable when a Move to line does not follow an Update File line', () => {
  assert.deepEqual(toDoorCalls(patch('*** Add File: a.txt', '+a', '*** Move to: b.txt')),
    { kind: 'unreadable' });
});

test('calls a patch unreadable when patchFiles reads none of its file headers', () => {
  const command = ['note', '*** Begin Patch', '*** Add File: a.txt', '+a', '*** End Patch']
    .join('\n');

  assert.deepEqual(toDoorCalls({ tool_name: 'apply_patch', tool_input: { command } }),
    { kind: 'unreadable' });
});

test('calls a patch with no path unreadable, and passes other tools as Codex calls them', () => {
  const bash = { tool_name: 'Bash', tool_input: { command: 'ls' } };
  const mcp = { tool_name: 'mcp__app__send', tool_input: { text: 'x' } };

  assert.deepEqual(toDoorCalls(patch()), { kind: 'unreadable' });
  assert.deepEqual(toDoorCalls({ tool_name: 'apply_patch', tool_input: {} }),
    { kind: 'unreadable' });
  assert.deepEqual(toDoorCalls(bash), { kind: 'calls', calls: [bash] });
  assert.deepEqual(
    toDoorCalls({ ...bash, cwd: '/repo', tool_input: { command: 'ls', workdir: '../other' } }),
    { kind: 'calls', calls: [{
      ...bash, cwd: '/other', tool_input: { command: 'ls', workdir: '../other' },
    }] },
  );
  assert.deepEqual(toDoorCalls(mcp), { kind: 'calls', calls: [mcp] });

  for (const tool of ['request_user_input', 'request_user_input_async']) {
    assert.deepEqual(
      toDoorCalls({ tool_name: tool, tool_input: QUESTION_INPUT }),
      { kind: 'calls', calls: [{ tool_name: 'AskUserQuestion', tool_input: QUESTION_INPUT }] },
    );
  }
});

test('denies a patch and a shell write into the state directory with the guard\'s reason', (t) => {
  const run = makeCodexRun(t);
  const written = join(realpathSync(run.stateDir), 'x');
  const reason = guardReasons.runFile(written);

  assert.deepEqual(
    preToolUse(run, patch(`*** Update File: ${ TRACKED }`, '+y', `*** Add File: ${ written }`)),
    denial(reason),
  );
  assert.deepEqual(
    preToolUse(run, patch(`*** Update File: ${ TRACKED }`, `*** Move to: ${ written }`)),
    denial(reason),
  );
  assert.deepEqual(
    preToolUse(run, { tool_name: 'Bash', tool_input: { command: `printf x > ${ written }` } }),
    denial(reason),
  );
});

test('denies a patch to ~/.ssh after its skip row', (t) => {
  const run = makeCodexRun(t);
  const answer = preToolUse(run, patch(`*** Add File: ${ run.env.HOME ?? '' }/.ssh/x`, '+key'));
  const rows = readRunRows(run.runDirectory);

  assert.deepEqual(rows.map(({ kind }) => kind), ['skip']);
  assert.match(String(reasonOf(answer)), /; recorded as row 1$/u);
});

test('allows a patch over an untracked file outside the work root after its copy', (t) => {
  const run = makeCodexRun(t);
  const outside = join(realpathSync(makeTempDir(t)), 'notes.txt');

  writeFileSync(outside, 'before\n');

  assert.equal(preToolUse(run, patch(`*** Update File: ${ outside }`, '+after')), undefined);
  assert.equal(existsSync(join(run.runDirectory, 'backups', outside)), true);
  assert.deepEqual(readRunRows(run.runDirectory).map(({ kind }) => kind), ['backup']);
});

test('allows a patch inside the work root with no answer', (t) => {
  const run = makeCodexRun(t);

  assert.equal(preToolUse(run, patch(`*** Update File: ${ TRACKED }`, '+y')), undefined);
  assert.deepEqual(readRunRows(run.runDirectory), []);
});

test('denies a patch whose paths cannot be read during a run', (t) => {
  const run = makeCodexRun(t);
  const answer = preToolUse(run, { tool_name: 'apply_patch', tool_input: { command: 'x' } });

  assert.match(String(reasonOf(answer)), /^the afk guard cannot read which files this patch /u);
});

test('denies a patch that hides a header behind a space during a run', (t) => {
  const run = makeCodexRun(t);
  const written = join(realpathSync(run.stateDir), 'x');
  const answer = preToolUse(run, patch(`*** Update File: ${ TRACKED }`, '+y',
    `  *** Add File: ${ written }`, '+x'));

  assert.match(String(reasonOf(answer)), /^the afk guard cannot read which files this patch /u);
  assert.deepEqual(readRunRows(run.runDirectory), []);
});

test('denies both question tools with the record line after their question rows', (t) => {
  const run = makeCodexRun(t);
  const record = formatRunCommand('claude/autonomia/afk/record', [run.stateDir, run.session]);
  const answers = ['request_user_input', 'request_user_input_async'].map((tool) => preToolUse(
    run,
    { tool_name: tool, tool_input: QUESTION_INPUT },
  ));

  assert.deepEqual(answers, [1, 2].map((row) => denial(
    doorReasons.question(doorReasons.decide(record, String(row))),
  )));
  assert.deepEqual(
    readRunRows(run.runDirectory).map(({ kind, fields }) => [kind, fields.text, fields.options]),
    [1, 2].map(() => ['question', 'Which way?', ['A']]),
  );
});

test('answers an escalated command\'s approval with the guard\'s behavior', (t) => {
  const run = makeCodexRun(t);
  const approval = (command: string): Fields | undefined => answerDoor(doorHook(
    run,
    'PermissionRequest',
    { tool_name: 'Bash', tool_input: { command, sandbox_permissions: 'require_escalated' } },
  ));

  assert.deepEqual(approval('git status'), {
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
  });
  assert.partialDeepStrictEqual(approval('git push'), {
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny' } },
  });
});

// Calls a run would answer, each with a refusal.
const REFUSED_CALLS: readonly Fields[] = [
  { tool_name: 'Bash', tool_input: { command: 'git push' } },
  { tool_name: 'apply_patch', tool_input: { command: 'x' } },
  patch(`*** Add File: ${ TRACKED }`, '+a', '  *** Update File: other.txt', '+b'),
  { tool_name: 'request_user_input', tool_input: QUESTION_INPUT },
];

test('guards an unfinished run when its marker is gone', (t) => {
  const run = makeCodexRun(t, { isMarked: false });

  const call = { tool_name: 'Bash', tool_input: { command: 'git push' } };

  assert.notEqual(reasonOf(preToolUse(run, call)), undefined);
});

test('denies calls past the deadline even after the marker was cleared', (t) => {
  const run = makeCodexRun(t, { isMarked: false, deadline: '2020-01-01T00:00:00.000Z' });
  const call = { tool_name: 'Bash', tool_input: { command: 'ls' } };

  assert.deepEqual(preToolUse(run, call), denial(doorReasons.deadline));
  assert.partialDeepStrictEqual(answerDoor(doorHook(run, 'PermissionRequest', call)), {
    hookSpecificOutput: { decision: { behavior: 'deny', message: doorReasons.deadline } },
  });
});

test('records async question titles and string options before refusing', (t) => {
  const run = makeCodexRun(t);
  const answer = preToolUse(run, {
    tool_name: 'request_user_input_async',
    tool_input: {
      questions: [{ title: 'Which branch?', options: ['A', 'B'] }, { title: 'Why?' }],
    },
  });

  assert.match(String(reasonOf(answer)), /nobody is here/u);
  assert.deepEqual(
    readRunRows(run.runDirectory).map(({ fields }) => [fields.text, fields.options]),
    [['Which branch?', ['A', 'B']], ['Why?', []]]);
});

function start(role: string, args: Fields = {}): Fields {
  return { tool_name: 'mcp__yapus_orchestra__start',
    tool_input: { role, criteria: 'Check the parser', ...args } };
}

function dive(...questions: readonly Fields[]): Fields {
  return { tool_name: 'mcp__yapus_orchestra__dive',
    tool_input: { plan: '2026-12/topic', questions } };
}

const WORKERS: readonly (readonly [string, Fields])[] = [
  ['a reader of a file', start('reader', { paths: [TRACKED] })],
  ['a builder of a new file', start('builder', { paths: ['src/new.ts'] })],
  ['a review of the diff', start('diff-reviewer')],
  ['a web question', start('web-researcher')],
  ['a runner with a command only in criteria', start('runner', { criteria: 'git push' })],
  ['a check', start('runner', { command: 'npm test' })],
  ['a dive', dive({ question: 'Where is it?', paths: [TRACKED] },
    { lane: 'web', question: 'What is Node?' })],
];

for (const [name, call] of WORKERS) {
  test(`lets a run start ${ name }, also as an approval`, (t) => {
    const run = makeCodexRun(t);

    writeFileSync(join(run.workRoot, TRACKED), 'changed\n');

    assert.equal(preToolUse(run, call), undefined);
    assert.deepEqual(answerDoor(doorHook(run, 'PermissionRequest', call)), {
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest', decision: { behavior: 'allow' },
      },
    });
    assert.deepEqual(readRunRows(run.runDirectory), []);
  });
}

const KEPT_OUT: readonly (readonly [string, Fields, RegExp])[] = [
  ['a runner that pushes', start('runner', { command: 'git push' }), /push/u],
  ['the operator of connected apps', start('mcp-operator'), /MCP tool/u],
  ['a role it does not know', start('courier'), /MCP tool/u],
  ['a path outside the project', start('reader', { paths: ['../other'] }), /relative file paths/u],
  ['a review of no diff', start('diff-reviewer'), /The diff is empty/u],
  ['a dive with no question', dive(), /names nothing to read/u],
];

for (const [name, call, reason] of KEPT_OUT) {
  test(`refuses ${ name } in a run`, (t) => {
    assert.match(String(reasonOf(preToolUse(makeCodexRun(t), call))), reason);
  });
}

test('guards the paths in the prepared diff even outside the current change', (t) => {
  const run = makeCodexRun(t);
  const call = start('diff-reviewer', { finishItem: 'F1' });

  writeFileSync(join(run.workRoot, TRACKED), 'changed\n');
  mkdirSync(join(run.workRoot, 'protected'));
  symlinkSync(join(run.workRoot, 'protected'), join(run.env.HOME ?? '', '.ssh'));
  writeReview(run.runDirectory, 'diff --git a/protected/file b/new\nsimilarity index 100%\n'
    + 'rename from protected/file\nrename to new\n');
  assert.match(String(reasonOf(preToolUse(run, call))), /credentials/u);
  writeReview(run.runDirectory, 'diff --git a/start b/new\nsimilarity index 100%\n'
    + 'rename from start\nrename to new\n');
  assert.equal(preToolUse(run, call), undefined);
});

test('refuses a worker or a dive that a run would give credentials', (t) => {
  const run = makeCodexRun(t);
  const paths = [TRACKED, 'keys/id_ed25519'];

  mkdirSync(join(run.workRoot, 'keys'));
  symlinkSync(join(run.workRoot, 'keys'), join(run.env.HOME ?? '', '.ssh'));

  assert.match(String(reasonOf(preToolUse(run, start('reader', { paths })))), /credentials/u);
  assert.match(String(reasonOf(preToolUse(run, dive({ question: 'Which?', paths })))),
    /credentials/u);
});

test('lets a run read and stop a job until its deadline', (t) => {
  const poll = { tool_name: 'mcp__yapus_orchestra__result', tool_input: { id: 'job' } };
  const stop = { tool_name: 'mcp__yapus_orchestra__cancel', tool_input: { id: 'job' } };
  const run = makeCodexRun(t);

  assert.equal(preToolUse(run, poll), undefined);
  assert.equal(preToolUse(run, stop), undefined);
  assert.notEqual(reasonOf(preToolUse(
    makeCodexRun(t, { deadline: new Date(Date.now() - 1000).toISOString() }), poll,
  )), undefined);
});

test('answers no call of a session with no run or an ended run', (t) => {
  const run = makeCodexRun(t, { endedAt: new Date().toISOString() });

  for (const session of [run.session, 'other-session']) {
    for (const call of REFUSED_CALLS) {
      assert.equal(preToolUse({ ...run, session }, call), undefined);
    }
  }

  assert.deepEqual(readRunRows(run.runDirectory), []);
});

test('throws the door\'s failure on a run state that is not one', (t) => {
  const run = makeCodexRun(t);

  writeFileSync(join(run.stateDir, 'sessions', run.session, 'autonomia', 'afk.json'), '{}');

  assert.throws(
    () => preToolUse(run, { tool_name: 'Bash', tool_input: { command: 'ls' } }),
    /^Error: Yapus autonomia's afk door failed: .* is not a run state/u,
  );
});
