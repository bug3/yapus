import assert from 'node:assert/strict';
import type { SpawnSyncReturns } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../hooks/shared/spawn/spawn-with-input.ts';
import {
  readDecisionRows,
} from '../../../../hooks/shared/decisions/read-decision-rows.ts';
import {
  readRunState,
  type RunState,
} from '../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  writeRunState,
} from '../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { makeTempFiles } from '../../../helpers/make-temp-repo.ts';
import { makeAutoMemory } from '../../../helpers/memory/make-auto-memory.ts';
import { makeMemoryProject } from '../../../helpers/memory/make-memory-project.ts';
import { runGit } from '../../../helpers/run-git.ts';
import { makeStateDirs } from '../../../helpers/state/make-state-dirs.ts';
import { getRunState } from '../../claude/shared/afk/helpers/make-afk-run.ts';
import {
  makeBoxInput,
  RECOMMENDED,
  SESSION_ID,
} from '../../claude/memento/decisions/capture/make-box-input.ts';

const RUN_SH = join(import.meta.dirname, '..', '..', '..', '..', 'hooks', 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 30000;
const EXECUTABLE = 0o755;
const SILENT = [0, '', ''];
const WORK_ITEM = { path: 'work/site.md', text: '---\ndescription: "The site"\n---\n' };
const FINISHER = 'orchestra:finisher';
const REVIEWER = 'orchestra:diff-reviewer';
const READER = 'orchestra:reader';
const RULE = {
  path: 'rules/a.md',
  text: `---\ndescription: "About a."\nevent: "launch ${ FINISHER }"\n---\n\nSay a.\n`,
};
// A topic file new in auto memory that does not say why every session needs it.
const UNDECLARED = '---\nname: x\ndescription: d\nmetadata:\n  type: project\n---\n\ntext\n';
const AUTH_STATUS = JSON.stringify({ authMethod: 'claude.ai', apiProvider: 'firstParty' });
// The launches an /afk run may make past those its session made before it.
const RUN_LAUNCHES = 200;
const FINISH = {
  items: [
    { id: 'F1', text: 'the guide reads well', check: { kind: 'review', paths: ['docs/**'] } },
  ],
  fences: [],
};

// One session's directories and the environment its hooks run with: the
// project it was opened in, the plugin data directory, the state directory
// it resolves to, which every program shares, and a configuration directory
// and HOME of its own.
interface Session {
  readonly projectRoot: string;
  readonly pluginDataDir: string;
  readonly dataDir: string;
  readonly configDirectory: string;
  readonly memoryDirectory: string;
  readonly env: NodeJS.ProcessEnv;
}

interface Run {
  readonly args?: readonly string[];
  readonly input?: object;
}

test('the mode program switching a session off quiets every program that reads the mode', (t) => {
  const session = makeSession(t, makeMemoryProject(t, [WORK_ITEM, RULE]));
  const { projectRoot } = session;

  assert.equal(runProgram(session, 'claude/orchestra/hunt/switch', {
    args: [session.pluginDataDir, SESSION_ID, projectRoot, 'on'],
  }).status, 0);

  const on = runQuietedPrograms(session, 'on');
  const switched = runProgram(session, 'claude/orchestra/mode', {
    args: [session.pluginDataDir, SESSION_ID, 'off'],
  });
  const logBefore = readFileSync(on.log, 'utf8');
  const off = runQuietedPrograms(session, 'off');

  assert.equal(switched.status, 0);
  assert.deepEqual(
    [on.policy, on.memoryStart, on.huntStart, on.recall, on.handover]
      .map(({ status, stdout }) => [status, stdout === '']),
    [[0, false], [0, false], [0, false], [0, false], [0, false]],
  );
  assert.ok(getContext(on.recall).includes('\non\n'));
  assert.ok(getContext(on.handover).includes('Say a.'));
  assert.match(on.memoryGate.stdout, /"permissionDecision":"deny"/u);
  assert.equal(on.nestedLaunch.status, 2);
  assert.deepEqual(
    readLines(on.log).map((line) => Object.keys(line)),
    [['time', 'prompt'], ['time', 'plan', 'file']],
  );
  assert.deepEqual(
    [off.policy, off.memoryStart, off.huntStart, off.recall, off.handover, off.memoryGate,
      off.nestedLaunch, off.remember, off.link].map(({ status, stdout, stderr }) => (
      [status, stdout, stderr])),
    Array.from({ length: 9 }, () => SILENT),
  );
  assert.equal(readFileSync(off.log, 'utf8'), logBefore);
});

// Each plugin's program runs with its own data directory, and both resolve
// to the one state directory of the configuration directory.
test('orchestra\'s mode program switches off a session memento\'s memory start reads', (t) => {
  const session = makeSession(t, makeMemoryProject(t, [WORK_ITEM]));
  const { configDirectory } = session;
  const orchestra = makeStateDirs(t, { plugin: 'orchestra', origin: 'inline', configDirectory });
  const memento = makeStateDirs(t, { plugin: 'memento', origin: 'inline', configDirectory });
  const startup = { session_id: SESSION_ID, hook_event_name: 'SessionStart', source: 'startup' };
  const mementoSession = {
    ...session,
    env: { ...session.env, CLAUDE_PLUGIN_DATA: memento.pluginDataDir },
  };
  const before = runProgram(mementoSession, 'claude/memento/memory/start', { input: startup });
  const switched = runProgram(session, 'claude/orchestra/mode', {
    args: [orchestra.pluginDataDir, SESSION_ID, 'off'],
  });
  const after = runProgram(mementoSession, 'claude/memento/memory/start', { input: startup });

  assert.deepEqual([before.status, before.stdout === ''], [0, false]);
  assert.deepEqual([switched.status, switched.stderr], [0, '']);
  assert.equal(
    readFileSync(
      join(memento.stateDirectory, 'sessions', SESSION_ID, 'orchestra', 'mode'),
      'utf8',
    ),
    'off\n',
  );
  assert.deepEqual([after.status, after.stdout, after.stderr], SILENT);
  assert.deepEqual(
    [readdirSync(orchestra.pluginDataDir), readdirSync(memento.pluginDataDir)],
    [[], []],
  );
});

test('decision capture, the afk door and afk recall go on in a session switched off', (t) => {
  const session = makeSession(t, makeMemoryProject(t, [WORK_ITEM]));
  const { dataDir, projectRoot } = session;

  const switched = runProgram(session, 'claude/orchestra/mode', {
    args: [session.pluginDataDir, SESSION_ID, 'off'],
  });
  const policy = runProgram(session, 'claude/orchestra/policy', {
    input: { session_id: SESSION_ID, hook_event_name: 'SessionStart', source: 'startup' },
  });
  const capture = spawnWithInput('bash', [RUN_SH, 'claude/memento/decisions/capture'], {
    cwd: projectRoot,
    encoding: 'utf8',
    env: session.env,
    input: makeBoxInput(RECOMMENDED),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
  const door = runProgram(session, 'claude/autonomia/afk/door', {
    input: {
      hook_event_name: 'PreToolUse',
      session_id: SESSION_ID,
      tool_name: 'Bash',
      tool_input: { command: 'git push' },
    },
  });

  const startedAt = new Date().toISOString();

  writeRunState(dataDir, SESSION_ID, getRunState(projectRoot, SESSION_ID, startedAt));

  const recall = runProgram(session, 'claude/autonomia/afk/recall', {
    input: { session_id: SESSION_ID, source: 'compact' },
  });
  const { rows } = readDecisionRows(
    join(String(session.env.HOME), '.yapus', 'user-data', 'decisions'),
  );

  assert.deepEqual([switched.status, [policy.status, policy.stdout, policy.stderr]], [0, SILENT]);
  assert.deepEqual([capture.status, rows.map(({ kind }) => kind)], [0, ['box', 'box']]);
  assert.deepEqual([door.status, door.stdout, door.stderr], SILENT);
  assert.deepEqual([recall.status, recall.stderr], [0, '']);
  assert.match(recall.stdout, /An \/afk run is active in this session\./u);
});

test('the limit program\'s limit refuses the launch past it and shows in status', (t) => {
  const session = makeSession(t, makeTempDir(t));

  const limit = runProgram(session, 'claude/orchestra/limit', {
    args: [session.pluginDataDir, SESSION_ID, '1'],
  });
  const first = launch(session, READER, '[deep] Find x');
  const second = launch(session, READER, '[deep] Find y');
  const status = runProgram(session, 'claude/orchestra/status', {
    args: [session.pluginDataDir, SESSION_ID],
  });

  assert.deepEqual([limit.status, first.status, second.status], [0, 0, 2]);
  assert.match(second.stderr, /1 subagents were launched in this session and its limit is 1;/u);
  assert.match(status.stdout, /\nlaunch limit: 1 \(session\)\nlaunches this session: 1\n/u);
});

test('an afk run sets its limit, admits the judge past it and gives the allowance back', (t) => {
  const session = makeAfkSession(t);
  const { dataDir, projectRoot } = session;

  const limit = runProgram(session, 'claude/orchestra/limit', {
    args: [session.pluginDataDir, SESSION_ID, '3'],
  });
  const before = [
    launch(session, READER, '[deep] Find x'),
    launch(session, READER, '[deep] Find y'),
  ];

  const start = runAfk(session, '/afk');
  const state = readState(session);
  const limitDuring = readStatusLimit(session);

  writeFileSync(join(state.runDirectory, 'finish.json'), JSON.stringify(FINISH));
  writeFileSync(join(projectRoot, 'docs', 'guide.md'), 'new\n');

  const during = launch(session, READER, '[deep] Find z');

  // The rest of the run's launches, used up as its subagents would.
  mkdirSync(join(dataDir, 'sessions', SESSION_ID, 'orchestra'), { recursive: true });
  appendFileSync(
    join(dataDir, 'sessions', SESSION_ID, 'orchestra', 'launches.log'),
    '+\n'.repeat(RUN_LAUNCHES - 1),
  );

  const pastLimit = launch(session, READER, '[deep] Find w');
  const judge = runProgram(session, 'claude/autonomia/afk/record', {
    args: [dataDir, SESSION_ID, 'judge', 'F1'],
  });
  const judgeLaunch = launch(session, REVIEWER, '[standard] judge F1');
  const read = runProgram(session, 'claude/autonomia/afk/door', {
    input: {
      hook_event_name: 'PreToolUse',
      session_id: SESSION_ID,
      cwd: projectRoot,
      agent_id: 'a1',
      agent_type: REVIEWER,
      tool_name: 'Read',
      tool_input: { file_path: join(state.runDirectory, 'judge', 'F1.diff') },
    },
  });
  const verdict = runProgram(session, 'claude/autonomia/afk/verdict', {
    input: {
      session_id: SESSION_ID,
      agent_id: 'a1',
      agent_type: REVIEWER,
      last_assistant_message: 'DONE\nAPPROVE',
    },
  });
  const rows = readRows(state.runDirectory);
  const end = runAfk(session, '/afk off');

  assert.deepEqual(
    [limit.status, ...before.map(({ status }) => status), start, during.status, end],
    [0, 0, 0, 0, 0, 0],
  );
  assert.equal(limitDuring, `launch limit: ${ String(2 + RUN_LAUNCHES) } (session)`);
  assert.deepEqual([pastLimit.status, judge.status, judgeLaunch.status], [2, 0, 0]);
  assert.match(pastLimit.stderr, /the run's launch limit is used up;/u);
  assert.equal(readLaunchLog(session).at(-1), `judge ${ state.runId } F1`);
  assert.deepEqual([read.status, JSON.parse(read.stdout)], [0, {
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' },
  }]);
  assert.deepEqual([verdict.status, verdict.stderr], [0, '']);
  assert.deepEqual(rows.map(({ kind, item, agentId, verdict: word }) => (
    [kind, item, agentId, word])), [
    ['judge', 'F1', undefined, undefined],
    ['judge-agent', 'F1', 'a1', undefined],
    ['verdict', 'F1', 'a1', 'APPROVE'],
  ]);
  // One launch left before the run and after it: the limit rose by the
  // run's launches, the judge's among them.
  assert.equal(readLaunchLog(session).length, 2 + RUN_LAUNCHES + 1);
  assert.equal(
    readStatusLimit(session),
    `launch limit: ${ String(3 + RUN_LAUNCHES + 1) } (session)`,
  );
});

test('the discussion start reads the session record the decisions start wrote', (t) => {
  const session = makeSession(t, makeTempDir(t));
  const { projectRoot } = session;
  const decisionsStart = runProgram(session, 'claude/memento/decisions/start', {
    input: { session_id: SESSION_ID, source: 'startup' },
  });
  const discussion = runProgram(session, 'claude/contextus/discussion/start', {
    args: [session.pluginDataDir, SESSION_ID, projectRoot],
  });
  const recordDirectory = join(String(session.env.HOME), '.yapus', 'user-data', 'decisions');

  assert.deepEqual([decisionsStart.status, discussion.status, discussion.stderr], [0, 0, '']);
  assert.ok(discussion.stdout.includes(` ${ projectRoot } ${ recordDirectory } <topic>\``));
});

interface Quieted {
  readonly policy: SpawnSyncReturns<string>;
  readonly memoryStart: SpawnSyncReturns<string>;
  readonly huntStart: SpawnSyncReturns<string>;
  readonly remember: SpawnSyncReturns<string>;
  readonly recall: SpawnSyncReturns<string>;
  readonly link: SpawnSyncReturns<string>;
  readonly memoryGate: SpawnSyncReturns<string>;
  readonly handover: SpawnSyncReturns<string>;
  readonly nestedLaunch: SpawnSyncReturns<string>;
  // The session's prompt log, which remember writes and link appends to.
  readonly log: string;
}

// Every program the mode quiets, run once in the session; the prompt and the
// plan file carry the name of the round, so a round writes lines of its own.
function runQuietedPrograms(session: Session, round: string): Quieted {
  const { projectRoot, memoryDirectory } = session;
  const startup = {
    session_id: SESSION_ID,
    hook_event_name: 'SessionStart',
    source: 'startup',
    transcript_path: join(dirname(memoryDirectory), `${ SESSION_ID }.jsonl`),
  };
  const policy = runProgram(session, 'claude/orchestra/policy', { input: startup });
  const memoryStart = runProgram(session, 'claude/memento/memory/start', { input: startup });
  const huntStart = runProgram(session, 'claude/orchestra/hunt/start', { input: startup });
  const remember = runProgram(session, 'claude/memento/remember', {
    input: { session_id: SESSION_ID, cwd: projectRoot, prompt: round },
  });
  const recall = runProgram(session, 'claude/memento/recall', {
    input: { session_id: SESSION_ID, source: 'compact' },
  });
  const link = runProgram(session, 'claude/memento/link', {
    input: makeCall('PostToolUse', 'Write', {
      file_path: join(projectRoot, '.yapus', 'plans', '2026-12', 'topic', `${ round }.md`),
      content: 'a',
    }),
  });
  const memoryGate = runProgram(session, 'claude/memento/gates/memory', {
    input: makeCall('PreToolUse', 'Write', {
      file_path: join(memoryDirectory, `${ round }.md`),
      content: UNDECLARED,
    }),
  });
  const handover = launch(session, FINISHER, `[deep] Finish ${ round }`);
  const nestedLaunch = runProgram(session, 'claude/orchestra/gates/launch', {
    input: { ...makeLaunch(READER, '[deep] Find x'), agent_id: 'a1' },
  });

  return {
    policy, memoryStart, huntStart, remember, recall, link, memoryGate, handover, nestedLaunch,
    log: findPromptLog(projectRoot),
  };
}

function launch(session: Session, type: string, description: string): SpawnSyncReturns<string> {
  return runProgram(session, 'claude/orchestra/gates/launch', {
    input: makeLaunch(type, description),
  });
}

function makeLaunch(type: string, description: string): object {
  return {
    session_id: SESSION_ID,
    tool_name: 'Agent',
    tool_input: { subagent_type: type, description, prompt: 'p' },
  };
}

function makeCall(event: string, tool: string, toolInput: object): object {
  return {
    session_id: SESSION_ID,
    hook_event_name: event,
    tool_name: tool,
    tool_input: toolInput,
  };
}

// A program run through run.sh in the session's project, with its arguments
// and its stdin.
function runProgram(session: Session, program: string, run: Run): SpawnSyncReturns<string> {
  return spawnWithInput('bash', [RUN_SH, program, ...run.args ?? []], {
    cwd: session.projectRoot,
    encoding: 'utf8',
    env: session.env,
    input: run.input === undefined ? '' : JSON.stringify(run.input),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// The typed prompt through the afk prompt hook, then the afk command; the
// exit of the command.
function runAfk(session: Session, prompt: string): number | null {
  const typed = runProgram(session, 'claude/autonomia/afk/prompt', {
    input: { session_id: SESSION_ID, cwd: session.projectRoot, prompt },
  });

  assert.deepEqual([typed.status, typed.stderr], [0, '']);

  const command = runProgram(session, 'claude/autonomia/afk/command', {
    args: [session.pluginDataDir, SESSION_ID],
  });

  assert.equal(command.stderr, '');

  return command.status;
}

function readState(session: Session): RunState {
  const read = readRunState(session.dataDir, SESSION_ID);

  assert.ok(read.kind === 'run');

  return read.state;
}

// The launch limit line the status program prints for the session.
function readStatusLimit(session: Session): string | undefined {
  const status = runProgram(session, 'claude/orchestra/status', {
    args: [session.pluginDataDir, SESSION_ID],
  });

  return status.stdout.split('\n').find((line) => line.startsWith('launch limit: '));
}

function readLaunchLog(session: Session): string[] {
  const path = join(session.dataDir, 'sessions', SESSION_ID, 'orchestra', 'launches.log');

  return readFileSync(path, 'utf8').split('\n').slice(0, -1);
}

function readRows(runDirectory: string): Readonly<Record<string, unknown>>[] {
  return readLines(join(runDirectory, 'record.jsonl'));
}

// The JSON object of each line of a file of JSON lines.
function readLines(path: string): Readonly<Record<string, unknown>>[] {
  return readFileSync(path, 'utf8').trimEnd().split('\n').map((line) => {
    const row: unknown = JSON.parse(line);

    assert.ok(isRecord(row));

    return row;
  });
}

// The one prompt log of the session under the project's sessions directory.
function findPromptLog(projectRoot: string): string {
  const directory = join(projectRoot, '.yapus', 'sessions');
  const names = readdirSync(directory, { encoding: 'utf8', recursive: true })
    .filter((name) => name.endsWith(`_${ SESSION_ID }.jsonl`));

  assert.equal(names.length, 1);

  return join(directory, String(names[0]));
}

// The context a hook's one JSON line hands the agent.
function getContext({ stdout }: { readonly stdout: string }): string {
  const output: unknown = JSON.parse(stdout);

  assert.ok(isRecord(output) && isRecord(output.hookSpecificOutput));

  return String(output.hookSpecificOutput.additionalContext);
}

function makeSession(t: TestContext, projectRoot: string): Session {
  const { configDirectory, memoryDirectory } = makeAutoMemory(t, []);
  const { pluginDataDir, stateDirectory, env } = makeStateDirs(t, {
    plugin: 'orchestra',
    origin: 'inline',
    configDirectory,
  });
  const home = makeTempDir(t);

  return {
    projectRoot,
    pluginDataDir,
    dataDir: stateDirectory,
    configDirectory,
    memoryDirectory,
    env: { ...env, TMPDIR: home, CLAUDE_PROJECT_DIR: projectRoot },
  };
}

// A session in a git repository whose first commit holds docs/guide.md, with
// a claude on PATH that reports a subscription login, as an /afk start reads it.
function makeAfkSession(t: TestContext): Session {
  const projectRoot = makeTempFiles(t, [{ path: 'docs/guide.md', text: 'old\n' }]);
  const bin = makeTempDir(t);
  const claude = join(bin, 'claude');
  const session = makeSession(t, projectRoot);

  runGit(['add', '--all'], projectRoot);
  runGit(['commit', '--quiet', '--message', 'start'], projectRoot);
  writeFileSync(claude, `#!/bin/sh\nprintf '%s\\n' '${ AUTH_STATUS }'\n`);
  chmodSync(claude, EXECUTABLE);

  return { ...session, env: { ...session.env, PATH: `${ bin }:${ process.env.PATH ?? '' }` } };
}
