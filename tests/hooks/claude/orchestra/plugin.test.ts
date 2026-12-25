import assert from 'node:assert/strict';
import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { spawnWithInput } from '../../../../hooks/shared/spawn/spawn-with-input.ts';
import {
  CONTRACT_PATH,
  getContext,
} from '../../../../hooks/claude/orchestra/contract/get-context.ts';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import {
  getEnvWithoutCompileCache,
} from '../../../helpers/compile-cache/get-env-without-compile-cache.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import {
  makeStepRuntime,
  type StepRuntime,
} from '../../../helpers/step-runtime/make-step-runtime.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const PLUGIN = join(ROOT, 'plugins', 'orchestra');
const HOOKS = join(ROOT, 'hooks');
const STEP_FILE = 'shell-step.sh';
const RESEARCH_PROGRAM = 'claude/orchestra/gates/research';
// The research gate's command: run.sh, whose shell step answers a Write that
// names no research writer alone, with its stderr in the error log, then the
// gate again without the log when the first run failed, then a pass.
const RESEARCH_GATE_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/gates/research'
  + ' 2>>"${CLAUDE_PLUGIN_DATA}/research-gate-errors.log"'
  + ' || bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/gates/research'
  + ' 2>/dev/null || exit 0';
// The deny the research gate's shell step prints for a call it could not read.
const FAILED_READ_DENY = `${ JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: 'yapus orchestra research: cannot read the tool call '
      + '(reading stdin failed); the write is blocked',
  },
}) }\n`;
// The variable that exports a function p to bash.
const FUNCTION_P_VARIABLE = 'BASH_FUNC_p%%';
const BASH = spawnSync('/bin/sh', ['-c', 'command -v bash'], { encoding: 'utf8' }).stdout.trim();
// A process of root reads every file, so a run.sh it cannot read does not arise.
const isRoot = process.getuid?.() === 0;

const CONTRACT_PROGRAM = 'claude/orchestra/contract';
// The SubagentStart command: run.sh, whose shell step prints the contract as
// the program renders it, so that the start of an agent that words no commit
// subject runs no Node.
const CONTRACT_COMMAND = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/contract';
const SUBAGENT_START = JSON.stringify({
  session_id: 's1',
  hook_event_name: 'SubagentStart',
  agent_id: 'a1',
  agent_type: 'orchestra:reader',
});
const RESEARCH_WRITER = 'orchestra:research-writer';
// More than a pipe buffer holds, 64 KiB on Linux and macOS.
const LARGE_CONTENT = 'x'.repeat(256 * 1024);
// More than a program's arguments and environment may hold: 1 MiB on macOS,
// 128 KiB for one string on Linux.
const ARGUMENTS_LIMIT_CONTENT = 'x'.repeat(1100 * 1024);
// Text of a Write that no trace and no log may hold.
const PRIVATE_TEXT = 'a private line of the Write';
// The shell options under which a shell traces or exports each assignment.
const PAYLOAD_OPTIONS = ['xtrace', 'allexport'] as const;
const SUBPROCESS_TIMEOUT_MS = 10000;
// How long a piped command is watched for an answer before the payload's last
// byte is written.
const HOLD_MS = 200;
// A deny as a gate prints it, and a stand-in run.sh that prints it.
const DENY_OUTPUT = '{"hookSpecificOutput":{"hookEventName":"PreToolUse",'
  + '"permissionDecision":"deny","permissionDecisionReason":"refused"}}\n';
const DENY_SCRIPT = `printf '%s' '${ DENY_OUTPUT }'\n`;

// A plugin root and its data dir, as Claude Code gives them to a hook command;
// an undefined data dir is left unset.
interface Plugin {
  readonly root: string;
  readonly dataDir: string | undefined;
}

// A plugin runtime that run.sh cannot run from: what its directory holds,
// what the environment changes, and the exit of the hook's bash.
interface BrokenRuntime {
  readonly name: string;
  readonly status: number;
  readonly arrange?: (runtime: string) => void;
  readonly env?: (t: TestContext) => Readonly<Record<string, string>>;
  readonly skip?: boolean;
}

const BROKEN_RUNTIMES: readonly BrokenRuntime[] = [
  { name: 'no run.sh', status: 127 },
  {
    name: 'a run.sh that cannot be read',
    status: 126,
    arrange: (runtime) => {
      writeFileSync(join(runtime, 'run.sh'), 'exit 0\n', { mode: 0o000 });
    },
    skip: isRoot,
  },
  { name: 'no bash on PATH', status: 127, env: (t) => ({ PATH: makeTempDir(t) }) },
];

// The repository's run.sh before a stand-in of a program, with and without
// the program's shell step, and the directory the stand-in records in.
interface StandIn {
  readonly runtime: StepRuntime;
  readonly record: string;
}
const SH = '/bin/sh';

test('registers every orchestra hook', () => {
  const hooks: unknown = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));

  assert.deepEqual(hooks, {
    hooks: {
      SessionStart: [
        {
          matcher: 'startup|resume|clear|compact|fork',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/policy',
              timeout: 30,
            },
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/hunt/start',
              timeout: 30,
            },
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/hybrid/start',
              timeout: 30,
            },
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/reread/start',
              timeout: 30,
            },
          ],
        },
      ],
      PreToolUse: [
        {
          matcher: 'Agent',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/gates/launch',
              timeout: 10,
              onFailure: 'block',
            },
          ],
        },
        {
          matcher: 'Bash',
          hooks: [
            {
              type: 'command',
              if: 'Bash(gh *)',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/gates/gh',
              timeout: 10,
              onFailure: 'block',
            },
            {
              type: 'command',
              if: 'Bash(bash * claude/orchestra/codex/run *)',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/codex/allow',
              timeout: 10,
            },
            {
              type: 'command',
              if: 'Bash(bash * claude/orchestra/hybrid/outcome *)',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/codex/allow',
              timeout: 10,
            },
          ],
        },
        // Every Write, since the gate judges the agent type and not the
        // path; with no onFailure a handler that times out lets it through.
        {
          matcher: 'Write',
          hooks: [
            {
              type: 'command',
              command: RESEARCH_GATE_COMMAND,
              timeout: 10,
            },
          ],
        },
        {
          matcher: 'Workflow',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/hybrid/dive',
              timeout: 10,
            },
          ],
        },
      ],
      PostToolUse: [
        {
          matcher: 'Agent',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/end',
              timeout: 10,
            },
          ],
        },
        {
          matcher: 'SendMessage',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/resume',
              timeout: 10,
            },
          ],
        },
      ],
      SubagentStart: [
        {
          matcher: '^orchestra:',
          hooks: [
            {
              type: 'command',
              command: CONTRACT_COMMAND,
              timeout: 10,
            },
          ],
        },
        {
          matcher: '^orchestra:codex$',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/codex/start',
              timeout: 10,
            },
          ],
        },
      ],
      SubagentStop: [
        {
          matcher: '^orchestra:|^fork$',
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/gates/return',
              timeout: 10,
              onFailure: 'block',
            },
          ],
        },
      ],
      Stop: [
        {
          hooks: [
            {
              type: 'command',
              command: 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/reread/stop'
                + ' 2>>"${CLAUDE_PLUGIN_DATA}/reread-errors.log" || exit 0',
              timeout: 15,
            },
          ],
        },
      ],
    },
  });
});

// The research writer is orchestra's agent, so orchestra installed alone runs
// the gate that bounds its writes: every PreToolUse command orchestra
// registers for a Write is run on the writer's Write to a project file.
test('refuses the research writer a Write to a project file with orchestra alone', (t) => {
  const root = makeTempDir(t);
  const payload = JSON.stringify({
    agent_id: 'a1',
    agent_type: 'orchestra:research-writer',
    hook_event_name: 'PreToolUse',
    tool_name: 'Write',
    tool_input: { file_path: join(root, 'notes.md'), content: 'text\n' },
  });
  const decisions = readWriteCommands().map((command) => readDecision(spawnWithInput(
    'bash',
    ['-c', String(command)],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        CLAUDE_PLUGIN_ROOT: PLUGIN,
        CLAUDE_PLUGIN_DATA: makeTempDir(t),
        CLAUDE_PROJECT_DIR: root,
      },
      input: payload,
      timeout: SUBPROCESS_TIMEOUT_MS,
    },
  )));

  assert.deepEqual(decisions, ['deny']);
});

// Exit 2 at PreToolUse blocks the write, so the registered command (pinned
// above) lets the write through when the gate or run.sh itself fails.
test('exits 0 with no output from the research gate command when run.sh exits 2', (t) => {
  const commandRun = runRegistered(RESEARCH_GATE_COMMAND, makeFailingPlugin(t, makeTempDir(t)));

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, '');
});

// A gate denies with JSON at exit 0, so the registered command runs the gate
// again without its error log when the log cannot be opened.
test('passes the deny of the research gate command under sh with a missing data dir', (t) => {
  const plugin = makeFailingPlugin(t, join(makeTempDir(t), 'missing'), DENY_SCRIPT);
  const commandRun = runRegistered(RESEARCH_GATE_COMMAND, plugin, SH);

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, DENY_OUTPUT);
});

test('passes the deny of the research gate command under sh with no data dir set', (t) => {
  const plugin = makeFailingPlugin(t, undefined, DENY_SCRIPT);
  const commandRun = runRegistered(RESEARCH_GATE_COMMAND, plugin, SH);

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, DENY_OUTPUT);
});

test('logs the stderr of run.sh once from the research gate command under sh', (t) => {
  const dataDir = makeTempDir(t);
  const plugin = makeFailingPlugin(t, dataDir, 'echo "gate failed" >&2\nexit 2\n');
  const commandRun = runRegistered(RESEARCH_GATE_COMMAND, plugin, SH);

  assert.equal(commandRun.status, 0);
  assert.equal(commandRun.stdout, '');
  assert.equal(readFileSync(join(dataDir, 'research-gate-errors.log'), 'utf8'), 'gate failed\n');
});

// Each Write runs through the gate's command with and without the gate's
// shell step: the answers match, and the step answers alone only where the
// payload names no research writer; any other reaches Node byte for byte.
test('answers every Write as the research gate without its shell step', (t) => {
  const project = makeTempDir(t);
  const { withStep, withoutStep } = makeStepRuntime(t, RESEARCH_PROGRAM);
  const standIn = makeStandIn(t, RESEARCH_PROGRAM);
  const rows = getWritePayloads(project).map(([name, payload]) => {
    const write = { shell: 'bash', payload, project };
    const answer = runWrite(
      RESEARCH_GATE_COMMAND,
      { root: withStep, dataDir: makeTempDir(t) },
      write,
    );
    const alone = runWrite(
      RESEARCH_GATE_COMMAND,
      { root: withoutStep, dataDir: makeTempDir(t) },
      write,
    );
    const { handed } = runStandIn(t, standIn, { payload, project });

    assert.deepEqual(answer, alone, name);
    assert.ok(handed === undefined || handed === payload, name);

    return [name, readAnswerDecision(answer), handed === undefined ? 'shell' : 'node'];
  });

  assert.deepEqual(rows, [
    ['a Write of the main agent', 'pass', 'shell'],
    ['the writer named plain', 'deny', 'node'],
    ['the writer named with an escaped colon', 'deny', 'node'],
    ['the writer named with an escaped hyphen', 'deny', 'node'],
    ['the writer named only in the content', 'pass', 'node'],
    ['a Write larger than a pipe buffer', 'pass', 'shell'],
    ['the writer\'s Write larger than a pipe buffer', 'deny', 'node'],
    ['a payload that is not JSON', 'pass', 'node'],
  ]);
});

// The error log cannot be opened, so the first run.sh never starts and the
// second gets the whole payload and refuses.
test('refuses the research writer from the research gate command with a missing data dir', (t) => {
  const project = makeTempDir(t);
  const plugin = { root: PLUGIN, dataDir: join(makeTempDir(t), 'missing') };
  const payload = toWritePayload(project, { agent_id: 'a1', agent_type: RESEARCH_WRITER });
  const answer = runWrite(RESEARCH_GATE_COMMAND, plugin, { shell: SH, payload, project });

  assert.equal(answer.status, 0);
  assert.equal(readAnswerDecision(answer), 'deny');
});

// A p the environment exports would carry the payload into the environment
// of Node, which a payload past the limit of arguments stops from starting.
test('refuses the research writer a large Write from the gate command with p exported', (t) => {
  const project = makeTempDir(t);
  const payload = toWritePayload(
    project,
    { agent_id: 'a1', agent_type: RESEARCH_WRITER },
    ARGUMENTS_LIMIT_CONTENT,
  );
  const answer = runWrite(RESEARCH_GATE_COMMAND, { root: PLUGIN, dataDir: makeTempDir(t) }, {
    shell: 'bash',
    payload,
    project,
    env: { p: 'exported' },
  });

  assert.deepEqual([answer.status, readAnswerDecision(answer), answer.log], [0, 'deny', '']);
});

// A limit of the step, on stdin Claude Code does not send: text that opens a
// JSON object and is not one passes with no line in the error log and no
// Node, where the gate alone logs its failure.
test('passes a payload that opens a JSON object and is not one with no log line', (t) => {
  const standIn = makeStandIn(t, RESEARCH_PROGRAM);
  const answer = runStandIn(t, standIn, { payload: '{not json', project: makeTempDir(t) });

  assert.deepEqual(answer, {
    status: 0,
    stdout: '',
    stderr: '',
    log: '',
    handed: undefined,
    functionP: undefined,
  });
});

// An exported SHELLOPTS turns xtrace or allexport on in the hook's shell and
// in run.sh, which turns both off before the step reads stdin, so the payload
// reaches no trace and no log, and Node starts with a payload past the limit
// of arguments. Both runs trace the same lines but for the plugin root.
for (const option of PAYLOAD_OPTIONS) {
  test(`answers the writer's large Write as the gate without its step with ${ option } exported`,
    (t) => {
      const project = makeTempDir(t);
      const payload = toWritePayload(
        project,
        { agent_id: 'a1', agent_type: RESEARCH_WRITER },
        `${ PRIVATE_TEXT }\n${ ARGUMENTS_LIMIT_CONTENT }`,
      );
      const { withStep, withoutStep } = makeStepRuntime(t, RESEARCH_PROGRAM);
      const answer = runTraced(t, withStep, { payload, project, option });
      const alone = runTraced(t, withoutStep, { payload, project, option });

      assert.deepEqual(answer, alone);
      assert.equal(readAnswerDecision(answer), 'deny');
      assert.equal(`${ answer.stderr }${ answer.log ?? '' }`.includes(PRIVATE_TEXT), false);
    });
}

// A cat that reads part of stdin and fails leaves the gate a payload it
// cannot judge, so the step blocks the Write with the gate's deny at exit 0,
// which runs no retry that could pass it, and starts no Node. Main's command
// blocked it at exit 2 with the reason on the hook's stderr.
test('denies the writer\'s Write naming the failed read when cat reads part of it', (t) => {
  const payload = JSON.stringify({
    session_id: 'session-1',
    tool_name: 'Write',
    tool_input: { file_path: '/r/a.md', content: 'x' },
    agent_type: RESEARCH_WRITER,
  });
  const standIn = makeStandIn(t, RESEARCH_PROGRAM);
  const answer = runStandIn(t, standIn, {
    payload,
    project: makeTempDir(t),
    env: { PATH: makeShortCatPath(t) },
  });

  assert.deepEqual(answer, {
    status: 0,
    stdout: FAILED_READ_DENY,
    stderr: '',
    log: '',
    handed: undefined,
    functionP: undefined,
  });
});

// With stdout closed as well, the step cannot print its deny and still exits
// 0, so the command passes the Write, where main's command blocked it at exit
// 2 before its retry.
test('passes the writer\'s Write when cat reads part of it and stdout is closed', (t) => {
  const payload = JSON.stringify({
    session_id: 'session-1',
    tool_name: 'Write',
    tool_input: { file_path: '/r/a.md', content: 'x' },
    agent_type: RESEARCH_WRITER,
  });
  const standIn = makeStandIn(t, RESEARCH_PROGRAM);
  const answer = runWrite(
    `exec >&-\n${ RESEARCH_GATE_COMMAND }`,
    { root: standIn.runtime.withStep, dataDir: makeTempDir(t) },
    {
      shell: 'bash',
      payload,
      project: makeTempDir(t),
      env: { PATH: makeShortCatPath(t) },
      baseEnv: getEnvWithoutCompileCache(process.env),
    },
  );

  assert.deepEqual(
    [answer.status, answer.stdout, answer.stderr, takeRecord(standIn, 'ran')],
    [0, '', '', undefined],
  );
});

test('hands stdin on to the gate when no cat is on PATH', (t) => {
  const payload = JSON.stringify({
    session_id: 'session-1',
    tool_name: 'Write',
    tool_input: { file_path: '/r/a.md', content: 'x' },
    agent_type: RESEARCH_WRITER,
  });
  const standIn = makeStandIn(t, RESEARCH_PROGRAM);
  const answer = runStandIn(t, standIn, {
    payload,
    project: makeTempDir(t),
    env: { PATH: makeNoCatPath(t) },
  });

  // bash names the cat it did not find, in the error log.
  assert.deepEqual(
    [answer.status, answer.handed, answer.log?.endsWith(': cat: command not found\n')],
    [0, payload, true],
  );
});

// The step unsets the variable p alone, so a function p the environment
// exports reaches Node's environment, where main's command, whose unset p
// found no variable, removed the function.
test('hands an exported function p on to Node with the writer\'s Write', (t) => {
  const project = makeTempDir(t);
  const payload = toWritePayload(project, { agent_id: 'a1', agent_type: RESEARCH_WRITER });
  const standIn = makeStandIn(t, RESEARCH_PROGRAM);
  const answer = runStandIn(t, standIn, {
    payload,
    project,
    env: Object.fromEntries([[FUNCTION_P_VARIABLE, '() {  :\n}']]),
  });

  assert.equal(answer.handed, payload);
  assert.match(answer.functionP ?? '', /^\(\) \{/u);
});

// When run.sh cannot run, the hook's bash fails inside the error log's
// redirection and the retry fails too, so the command passes every Write with
// bash's line in the log, where main's command answered a Write that names no
// research writer in its own shell with no line.
for (const broken of BROKEN_RUNTIMES) {
  test(`passes every Write with bash's line in the error log with ${ broken.name }`, {
    skip: broken.skip === true,
  }, (t) => {
    const project = makeTempDir(t);
    const payloads = [
      toWritePayload(project, {}),
      toWritePayload(project, { agent_id: 'a1', agent_type: RESEARCH_WRITER }),
    ];
    const answers = payloads.map((payload) => {
      const answer = runWrite(RESEARCH_GATE_COMMAND, makeBrokenPlugin(t, broken), {
        shell: BASH,
        payload,
        project,
        env: broken.env?.(t) ?? {},
      });

      return [answer.status, answer.stdout, answer.stderr, /^[^\n]*bash: [^\n]+\n$/u
        .test(answer.log ?? '')];
    });
    const brokenAnswer = [0, '', '', true];

    assert.deepEqual(answers, [brokenAnswer, brokenAnswer]);
  });
}

for (const program of [RESEARCH_PROGRAM, CONTRACT_PROGRAM]) {
  test(`passes shellcheck with no findings on its shell step for ${ program }`, () => {
    const shellcheckRun = spawnSync('shellcheck', [join(HOOKS, program, STEP_FILE)], {
      encoding: 'utf8',
      timeout: SUBPROCESS_TIMEOUT_MS,
    });

    assert.deepEqual([shellcheckRun.status, shellcheckRun.stdout], [0, '']);
  });
}

// A PATH with no cat: links to bash, to the dirname run.sh finds its own
// directory by, and to node alone.
function makeNoCatPath(t: TestContext): string {
  const bin = makeTempDir(t);

  for (const name of ['bash', 'dirname', 'node']) {
    const found = spawnSync('/bin/sh', ['-c', `command -v ${ name }`], { encoding: 'utf8' });

    if (found.status === 0) {
      symlinkSync(found.stdout.trim(), join(bin, name));
    }
  }

  return bin;
}

// A PATH whose first cat copies 50 bytes of its stdin and fails, as a short
// read that ends in an error does, then the PATH of the tests. dd reads one
// byte at a time, so the rest of stdin is left to the next reader.
function makeShortCatPath(t: TestContext): string {
  const bin = makeTempDir(t);

  writeFileSync(join(bin, 'cat'), '#!/bin/sh\ndd bs=1 count=50 2>/dev/null\nexit 1\n', {
    mode: 0o755,
  });

  return `${ bin }:${ process.env.PATH ?? '' }`;
}

// Each subagent start runs through the contract's command with and without
// the contract's shell step: the answers match.
test('answers a subagent start as the contract program without its shell step', (t) => {
  const { withStep, withoutStep } = makeStepRuntime(t, CONTRACT_PROGRAM);
  const answer = runSubagentStart(t, { root: withStep });
  const alone = runSubagentStart(t, { root: withoutStep });

  assert.deepEqual(answer, alone);
  assert.equal(alone.status, 0);
  assert.match(alone.stdout, /"hookEventName":"SubagentStart".*within 12000 characters/);
});

// An agent that words commit subjects gets the program's answer, which adds
// the subject's rule in a project whose commits are judged.
test('answers a finisher start as the contract program, with the subject rule', (t) => {
  const { withStep, withoutStep } = makeStepRuntime(t, CONTRACT_PROGRAM);
  const start = {
    payload: SUBAGENT_START.replace('orchestra:reader', 'orchestra:finisher'),
    env: { CLAUDE_PROJECT_DIR: ROOT, HOME: makeTempDir(t) },
  };
  const answer = runSubagentStart(t, { ...start, root: withStep });
  const alone = runSubagentStart(t, { ...start, root: withoutStep });

  assert.deepEqual(answer, alone);
  assert.equal(alone.status, 0);
  assert.match(alone.stdout, /within 12000 characters.*\\n- Commit subject: type\(scope\): verb /);
});

test('gives a finisher the contract alone with no node on PATH', (t) => {
  const { withStep } = makeStepRuntime(t, CONTRACT_PROGRAM);
  const answer = runSubagentStart(t, {
    root: withStep,
    payload: SUBAGENT_START.replace('orchestra:reader', 'orchestra:finisher'),
    env: { PATH: makeNoNodePath(t) },
  });

  assert.deepEqual([answer.status, answer.stdout], [0, `${ renderContract() }\n`]);
  assert.match(answer.stderr, /^yapus run\.sh: node not found; install Node /);
});

// The step holds the one copy of the contract as the program renders it, and
// prints it alone: a stand-in of the program never runs.
test('prints the contract as the program renders it in the shell step alone', (t) => {
  const standIn = makeStandIn(t, CONTRACT_PROGRAM);
  const answer = runSubagentStart(t, {
    root: standIn.runtime.withStep,
    baseEnv: getEnvWithoutCompileCache(process.env),
  });

  assert.deepEqual(answer, { status: 0, stdout: `${ renderContract() }\n`, stderr: '' });
  assert.equal(takeRecord(standIn, 'ran'), undefined);
});

// A payload past a pipe buffer is read whole before the answer: with all but
// its last byte written, the step has printed nothing, and once the last byte
// is written and stdin closed, writing it has not failed and the answer is
// the program's answer to a small start.
test('reads a subagent start larger than a pipe buffer before it answers', async (t) => {
  const payload = JSON.stringify({ hook_event_name: 'SubagentStart', pad: LARGE_CONTENT });
  const { withStep, withoutStep } = makeStepRuntime(t, CONTRACT_PROGRAM);
  const answer = await runSubagentStartPiped(t, { root: withStep, payload });
  const alone = runSubagentStart(t, { root: withoutStep });

  assert.deepEqual(answer, { ...alone, stdoutBeforeLastByte: '' });
});

// A node that cannot start, here none on PATH, does not keep the contract
// from a subagent: the step reads the payload with cat and prints the
// contract where the program, under the same PATH, exits 2 with run.sh's line
// that node is not found and how to install it.
test('gives a subagent the contract from the shell step with no node on PATH', (t) => {
  const env = { PATH: makeNoNodePath(t) };
  const { withStep, withoutStep } = makeStepRuntime(t, CONTRACT_PROGRAM);
  const answer = runSubagentStart(t, { root: withStep, env });
  const alone = runSubagentStart(t, { root: withoutStep, env, stdin: 'null' });

  assert.deepEqual(answer, { status: 0, stdout: `${ renderContract() }\n`, stderr: '' });
  assert.deepEqual([alone.status, alone.stdout], [2, '']);
  assert.match(alone.stderr, /^yapus run\.sh: node not found; install Node /);
});

// A PATH with no node: links to bash, to cat and to the dirname run.sh finds
// its own directory with.
function makeNoNodePath(t: TestContext): string {
  const bin = makeTempDir(t);

  for (const name of ['bash', 'cat', 'dirname']) {
    const found = spawnSync('/bin/sh', ['-c', `command -v ${ name }`], { encoding: 'utf8' });

    if (found.status === 0) {
      symlinkSync(found.stdout.trim(), join(bin, name));
    }
  }

  return bin;
}

// Under an exported errexit a failed read would end run.sh before the print,
// so the step goes on past a cat that fails on a closed stdin and past no cat
// on PATH, and answers as the program, which needs none for a reader's start.
test('answers a start as the contract program with errexit exported and stdin closed', (t) => {
  const { withStep, withoutStep } = makeStepRuntime(t, CONTRACT_PROGRAM);
  const start = { env: { SHELLOPTS: 'errexit' }, stdin: 'closed' } as const;
  const answer = runSubagentStart(t, { ...start, root: withStep });
  const alone = runSubagentStart(t, { ...start, root: withoutStep });

  assert.deepEqual(answer, alone);
  assert.equal(alone.status, 0);
});

test('answers a start as the contract program with errexit exported and no cat on PATH', (t) => {
  const { withStep, withoutStep } = makeStepRuntime(t, CONTRACT_PROGRAM);
  const start = { env: { SHELLOPTS: 'errexit', PATH: makeNoCatPath(t) }, stdin: 'null' } as const;
  const answer = runSubagentStart(t, { ...start, root: withStep });
  const alone = runSubagentStart(t, { ...start, root: withoutStep });

  assert.deepEqual(answer, alone);
  assert.equal(alone.status, 0);
});

// An exported SHELLOPTS turns xtrace on in the hook's shell and in run.sh,
// which turns it off before the step runs, so both runs trace the same lines
// but for the plugin root.
test('answers a subagent start as the contract program with xtrace exported', (t) => {
  const { withStep, withoutStep } = makeStepRuntime(t, CONTRACT_PROGRAM);
  const [answer, alone] = [withStep, withoutStep].map((root) => {
    const run = runSubagentStart(t, { root, env: { SHELLOPTS: 'xtrace' } });

    return { ...run, stderr: run.stderr.replaceAll(root, '<root>') };
  });

  assert.deepEqual(answer, alone);
  assert.equal(answer?.status, 0);
});

// When run.sh cannot run, the hook's bash fails with its line on stderr and
// no contract is printed, where main's command printed it from its own shell.
// That bash reads no stdin, so a payload written to it can meet a closed pipe:
// stdin is the null device here.
for (const broken of BROKEN_RUNTIMES) {
  test(`exits ${ String(broken.status) } with no contract on a subagent start with ${
    broken.name }`, { skip: broken.skip === true }, (t) => {
    const answer = runSubagentStart(t, {
      root: makeBrokenPlugin(t, broken).root,
      shell: BASH,
      env: broken.env?.(t) ?? {},
      stdin: 'null',
    });

    assert.deepEqual(
      [answer.status, answer.stdout, /^[^\n]*bash: [^\n]+\n$/u.test(answer.stderr)],
      [broken.status, '', true],
    );
  });
}

// An install copies only the plugin directory and copies a link to elsewhere
// in the repository as content, so the hooks reach the plugin through this.
test('links the plugin runtime to the repository hooks', () => {
  assert.equal(realpathSync(join(PLUGIN, 'runtime')), realpathSync(join(ROOT, 'hooks')));
});

// The SubagentStart output the contract hook writes, without its newline.
function renderContract(): string {
  const context = getContext(CONTRACT_PATH);

  assert.ok(context.kind === 'output');

  return context.json;
}

// How the contract's command runs: the plugin root, the shell, bash unless
// given, variables added to the environment, the test's own unless baseEnv
// is given, the payload, SUBAGENT_START unless given, and, in place of the
// payload, a stdin that is closed or /dev/null.
interface SubagentStart {
  readonly root: string;
  readonly shell?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly baseEnv?: NodeJS.ProcessEnv;
  readonly payload?: string;
  readonly stdin?: 'closed' | 'null';
}

// The contract's command run as the start says, with a data dir of its own;
// the payload must reach it whole.
function runSubagentStart(
  t: TestContext,
  start: SubagentStart,
): Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr'> {
  const {
    root,
    shell = 'bash',
    env,
    baseEnv = process.env,
    payload = SUBAGENT_START,
    stdin,
  } = start;
  const shellArgs = ['-c', CONTRACT_COMMAND];
  // For a closed stdin, /bin/sh closes its own and runs the shell in its place.
  const [file, args] = stdin === 'closed'
    ? ['/bin/sh', ['-c', 'exec "$@" <&-', 'sh', shell, ...shellArgs]]
    : [shell, shellArgs];
  const { error, status, stdout, stderr } = spawnWithInput(file, args, {
    encoding: 'utf8',
    env: { ...baseEnv, ...env, CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: makeTempDir(t) },
    ...stdin === undefined ? { input: payload } : { stdio: ['ignore', 'pipe', 'pipe'] },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.equal(error, undefined);

  return { status, stdout, stderr };
}

// The contract's command run as runSubagentStart runs it, but as Claude Code
// writes a payload: to a stdin pipe that is closed once the payload is
// written, while the test waits on the command. With an input past a pipe
// buffer, spawnSync at times kept stdin open after the command had read the
// last byte, when the command read it at once, as cat to /dev/null does, so a
// step that waits for the end of stdin waited until the timeout. All but the
// last byte is written first, and what the command printed by HOLD_MS after
// that write is done is kept apart; a command that waits for the end of stdin
// has printed nothing by then however long the wait, so the wait bounds only
// how soon a command that answers early is seen. A failed write of the
// payload fails the run.
async function runSubagentStartPiped(
  t: TestContext,
  start: Pick<SubagentStart, 'root' | 'payload'>,
): Promise<PipedAnswer> {
  const { root, payload = SUBAGENT_START } = start;
  const child = spawn('bash', ['-c', CONTRACT_COMMAND], {
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: makeTempDir(t) },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
  // Taken at once, since a command that ends early closes before the wait ends.
  const closed = once(child, 'close');
  const stdout: string[] = [];
  const stderr: string[] = [];
  const writeErrors: Error[] = [];

  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    stdout.push(chunk);
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr.push(chunk);
  });
  child.stdin.on('error', (error) => {
    writeErrors.push(error);
  });
  await new Promise((resolve) => {
    child.stdin.write(payload.slice(0, -1), resolve);
  });
  await setTimeout(HOLD_MS);

  const stdoutBeforeLastByte = stdout.join('');

  child.stdin.end(payload.slice(-1));
  await closed;

  assert.deepEqual(writeErrors, []);

  return {
    status: child.exitCode,
    stdout: stdout.join(''),
    stderr: stderr.join(''),
    stdoutBeforeLastByte,
  };
}

// What a piped SubagentStart command answered, and what it printed before the
// payload's last byte was written.
interface PipedAnswer extends Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr'> {
  readonly stdoutBeforeLastByte: string;
}

// The commands of orchestra's PreToolUse groups whose matcher names Write.
function readWriteCommands(): unknown[] {
  const file: unknown = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));
  const events = isRecord(file) ? file.hooks : undefined;
  const groups = isRecord(events) ? events.PreToolUse : undefined;

  return (Array.isArray(groups) ? groups : []).flatMap((group: unknown) => (
    isRecord(group) && String(group.matcher).split('|').includes('Write')
      && Array.isArray(group.hooks)
      ? group.hooks.map((hook: unknown) => (isRecord(hook) ? hook.command : undefined))
      : []
  ));
}

// The permission decision a PreToolUse command printed, or its exit status
// and stderr when it printed none.
function readDecision(commandRun: SpawnSyncReturns<string>): unknown {
  if (commandRun.stdout === '') {
    return [commandRun.status, commandRun.stderr];
  }

  const output: unknown = JSON.parse(commandRun.stdout);
  const specific = isRecord(output) ? output.hookSpecificOutput : undefined;

  return isRecord(specific) ? specific.permissionDecision : undefined;
}

// What a Write command answered, with its error log's text, undefined when
// the command left no log.
interface Answer {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly log: string | undefined;
}

// Write payloads, each named: the main agent's, the research writer's as
// Claude Code spells its name and as JSON escapes can, and text that is not
// JSON.
function getWritePayloads(project: string): readonly (readonly [string, string])[] {
  const write = (agent: Record<string, string>, content?: string): string => (
    toWritePayload(project, agent, content)
  );
  const writer = { agent_id: 'a1', agent_type: RESEARCH_WRITER };

  return [
    ['a Write of the main agent', write({})],
    ['the writer named plain', write(writer)],
    ['the writer named with an escaped colon',
      write(writer).replace(RESEARCH_WRITER, 'orchestra\\u003aresearch-writer')],
    ['the writer named with an escaped hyphen',
      write(writer).replace(RESEARCH_WRITER, 'orchestra:research\\u002dwriter')],
    ['the writer named only in the content', write({}, `Launch ${ RESEARCH_WRITER }.\n`)],
    ['a Write larger than a pipe buffer', write({}, LARGE_CONTENT)],
    ['the writer\'s Write larger than a pipe buffer', write(writer, LARGE_CONTENT)],
    ['a payload that is not JSON', 'not json\n'],
  ];
}

// A PreToolUse payload of a Write to notes.md in the project, by the agent
// the fields name, the main agent's when they name none.
function toWritePayload(
  project: string,
  agent: Record<string, string>,
  content = 'A note.\n',
): string {
  return JSON.stringify({
    session_id: 's1',
    hook_event_name: 'PreToolUse',
    tool_name: 'Write',
    ...agent,
    tool_input: { file_path: join(project, 'notes.md'), content },
  });
}

// A hooks directory of the repository's run.sh, its node check and the
// program's shell step beside a stand-in of the program. The stand-in writes
// the stdin it gets to the record directory's ran and the function p its
// environment holds, if any, to function, and exits 0 with no output.
function makeStandIn(t: TestContext, program: string): StandIn {
  const hooks = makeTempDir(t);
  const record = makeTempDir(t);
  const standIn = "import { writeFileSync } from 'node:fs';\n"
    + "import { buffer } from 'node:stream/consumers';\n"
    + `writeFileSync(${ JSON.stringify(join(record, 'ran')) }, await buffer(process.stdin));\n`
    + `const functionP = process.env[${ JSON.stringify(FUNCTION_P_VARIABLE) }];\n`
    + 'if (functionP !== undefined) {\n'
    + `  writeFileSync(${ JSON.stringify(join(record, 'function')) }, functionP);\n`
    + '}\n';

  symlinkSync(join(HOOKS, 'run.sh'), join(hooks, 'run.sh'));
  symlinkSync(join(HOOKS, 'node-check'), join(hooks, 'node-check'));
  mkdirSync(join(hooks, program), { recursive: true });
  writeFileSync(join(hooks, program, 'main.ts'), standIn);
  symlinkSync(join(HOOKS, program, STEP_FILE), join(hooks, program, STEP_FILE));

  return { runtime: makeStepRuntime(t, program, hooks), record };
}

// What the research gate's command answers through the stand-in's root with
// the step, and what the stand-in recorded, which is then removed: the stdin
// it got and the function p of its environment, each undefined when it did
// not run or held none. The temporary program gets no compile cache: no
// later run would read the entries it wrote.
function runStandIn(
  t: TestContext,
  standIn: StandIn,
  write: Omit<Write, 'shell' | 'baseEnv'>,
): Answer & { readonly handed: string | undefined; readonly functionP: string | undefined } {
  const answer = runWrite(
    RESEARCH_GATE_COMMAND,
    { root: standIn.runtime.withStep, dataDir: makeTempDir(t) },
    { ...write, shell: 'bash', baseEnv: getEnvWithoutCompileCache(process.env) },
  );

  return {
    ...answer,
    handed: takeRecord(standIn, 'ran'),
    functionP: takeRecord(standIn, 'function'),
  };
}

// The text of the stand-in's record file named, removed, or undefined.
function takeRecord(standIn: StandIn, name: string): string | undefined {
  const path = join(standIn.record, name);
  const text = existsSync(path) ? readFileSync(path, 'utf8') : undefined;

  rmSync(path, { force: true });

  return text;
}

// The research gate's command run by bash through the root given with the
// shell option exported in SHELLOPTS, the root replaced in stderr and the log.
function runTraced(
  t: TestContext,
  root: string,
  { payload, project, option }: { payload: string; project: string; option: string },
): Answer {
  const answer = runWrite(RESEARCH_GATE_COMMAND, { root, dataDir: makeTempDir(t) }, {
    shell: 'bash',
    payload,
    project,
    env: { SHELLOPTS: option },
  });

  return {
    ...answer,
    stderr: answer.stderr.replaceAll(root, '<root>'),
    log: answer.log?.replaceAll(root, '<root>'),
  };
}

// A plugin root whose runtime is the broken one, with a data dir of its own.
function makeBrokenPlugin(t: TestContext, broken: BrokenRuntime): Plugin {
  const root = makeTempDir(t);

  mkdirSync(join(root, 'runtime'));
  broken.arrange?.(join(root, 'runtime'));

  return { root, dataDir: makeTempDir(t) };
}

// How a Write command runs: the shell, the payload as stdin, the project as
// the session's directory, and variables added to the environment, the
// test's own unless baseEnv is given.
interface Write {
  readonly shell: string;
  readonly payload: string;
  readonly project: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly baseEnv?: NodeJS.ProcessEnv;
}

// A Write command run as the write says.
function runWrite(command: string, plugin: Plugin, write: Write): Answer {
  const { shell, payload, project, env, baseEnv = process.env } = write;
  const commandRun = spawnWithInput(shell, ['-c', command], {
    encoding: 'utf8',
    env: {
      ...baseEnv,
      ...env,
      CLAUDE_PLUGIN_ROOT: plugin.root,
      CLAUDE_PLUGIN_DATA: plugin.dataDir,
      CLAUDE_PROJECT_DIR: project,
    },
    input: payload,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
  const log = join(plugin.dataDir ?? '', 'research-gate-errors.log');

  return {
    status: commandRun.status,
    stdout: commandRun.stdout,
    stderr: commandRun.stderr,
    log: existsSync(log) ? readFileSync(log, 'utf8') : undefined,
  };
}

// The permission decision an answer printed, or 'pass' when it printed none.
function readAnswerDecision(answer: Answer): unknown {
  if (answer.stdout === '') {
    return 'pass';
  }

  const output: unknown = JSON.parse(answer.stdout);
  const specific = isRecord(output) ? output.hookSpecificOutput : undefined;

  return isRecord(specific) ? specific.permissionDecision : undefined;
}

// A plugin whose runtime/run.sh is the given script, by default one that
// fails at once, with the data dir given.
function makeFailingPlugin(
  t: TestContext,
  dataDir: string | undefined,
  script = 'exit 2\n',
): Plugin {
  const root = makeTempDir(t);

  mkdirSync(join(root, 'runtime'));
  writeFileSync(join(root, 'runtime', 'run.sh'), script);

  return { root, dataDir };
}

// A registered command run under the shell named, bash unless a test names
// another, with the plugin's root and data dir.
function runRegistered(command: string, plugin: Plugin, shell = 'bash'): SpawnSyncReturns<string> {
  return spawnWithInput(shell, ['-c', command], {
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: plugin.root, CLAUDE_PLUGIN_DATA: plugin.dataDir },
    input: '',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
