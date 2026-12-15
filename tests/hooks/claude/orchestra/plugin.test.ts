import assert from 'node:assert/strict';
import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import {
  CONTRACT_PATH,
  getContext,
} from '../../../../hooks/claude/orchestra/contract/get-context.ts';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const PLUGIN = join(ROOT, 'plugins', 'orchestra');
// What the research gate command says when it blocks a call it could not read.
const FAILED_READ_MESSAGE = 'yapus orchestra research: cannot read the tool call '
  + '(reading stdin failed); the write is blocked\n';
// The gate judges only the research writer, and JSON spells a name in other
// bytes only through a \u escape, so a payload that opens a JSON object and
// holds neither the writer's name nor a \u is passed in the shell; any other
// reaches the gate byte for byte, inside the error log's group. Before it
// reads stdin the step turns xtrace and allexport off, with no trace of its
// own, and unsets p, so neither an option nor a p the environment exports
// traces the payload or carries it into the environment of run.sh, which a
// large payload would stop from starting. A capture with no cat to run hands
// stdin on to the gate; one whose cat fails may have read part of it, so the
// command blocks the call on the hook's stderr and runs no fallback that
// could pass it.
const RESEARCH_GATE_STEP = '{ set +ax; } 2>/dev/null; '
  + '{ unset p; if p=$(cat && echo .); then case "${p%.}" in'
  + ' *research-writer* | *\'\\u\'*) ;; \'{\'*) exit 0 ;; esac; printf \'%s\' "${p%.}" | ';
const RESEARCH_GATE_COMMAND = `${ RESEARCH_GATE_STEP }bash "\${CLAUDE_PLUGIN_ROOT}/runtime/run.sh"`
  + ' claude/orchestra/gates/research; elif [ $? = 127 ]; then'
  + ' bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/gates/research;'
  + ` else echo '${ FAILED_READ_MESSAGE.trimEnd() }' >&3; exit 2; fi; }`
  + ' 3>&2 2>>"${CLAUDE_PLUGIN_DATA}/research-gate-errors.log"'
  + ' || bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/gates/research'
  + ' 2>/dev/null || exit 0';
// The command before the shell step, the gate alone, which the step must
// answer as.
const GATE_ALONE_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/gates/research'
  + ' 2>>"${CLAUDE_PLUGIN_DATA}/research-gate-errors.log"'
  + ' || bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/gates/research'
  + ' 2>/dev/null || exit 0';
// The SubagentStart command prints the contract as the hook renders it in
// the shell, so a subagent start runs no node; the registration pin fails
// until hooks.json holds what contract.md and the cap render. It reads the
// payload first, so the shell does not end before Claude Code has written
// it, which would fail that write with EPIPE; a read that fails, on a closed
// stdin or with no cat, goes on to the print, under errexit too, since the
// hook alone reads no stdin. Before that it turns xtrace and
// allexport off, with no trace of its own, as every shell step does. When
// stdout is gone, no answer reaches the caller, as with the hook alone.
const CONTRACT_STEP = '{ set +ax; } 2>/dev/null; cat >/dev/null 2>&1 || :; '
  + `printf '%s\\n' ${ quoteForShell(renderContract()) } || `;
// The command before the shell step, the contract hook alone, which the step
// must answer as.
const CONTRACT_ALONE_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/orchestra/contract';
const CONTRACT_COMMAND = `${ CONTRACT_STEP }${ CONTRACT_ALONE_COMMAND }`;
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
const SH = '/bin/sh';
const ZSH = 'zsh';
const hasZsh = spawnSync(ZSH, ['-c', 'exit 0']).status === 0;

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
  const decisions = readWriteCommands().map((command) => readDecision(spawnSync(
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

// Each Write runs through the registered command and through the gate alone:
// the answers match, and the shell step answers alone only where the payload
// names no research writer.
for (const shell of ['bash', SH, ZSH]) {
  test(`answers every Write as the research gate alone does under ${ shell }`, {
    skip: shell === ZSH && !hasZsh,
  }, (t) => {
    const project = makeTempDir(t);
    const rows = getWritePayloads(project).map(([name, payload]) => {
      const record = join(makeTempDir(t), 'record');
      const answer = runWrite(RESEARCH_GATE_COMMAND, makeRecordingPlugin(t, record), {
        shell,
        payload,
        project,
      });
      const alone = runWrite(GATE_ALONE_COMMAND, { root: PLUGIN, dataDir: makeTempDir(t) }, {
        shell: 'bash',
        payload,
        project,
      });

      assert.deepEqual(answer, alone, name);

      return [name, readAnswerDecision(answer), existsSync(record) ? 'gate' : 'shell'];
    });

    assert.deepEqual(rows, [
      ['a Write of the main agent', 'pass', 'shell'],
      ['the writer named plain', 'deny', 'gate'],
      ['the writer named with an escaped colon', 'deny', 'gate'],
      ['the writer named with an escaped hyphen', 'deny', 'gate'],
      ['the writer named only in the content', 'pass', 'gate'],
      ['a Write larger than a pipe buffer', 'pass', 'shell'],
      ['the writer\'s Write larger than a pipe buffer', 'deny', 'gate'],
      ['a payload that is not JSON', 'pass', 'gate'],
    ]);
  });
}

// The step reads stdin inside the error log's group, so when the log cannot
// be opened the second attempt still gets the whole payload and refuses.
test('refuses the research writer from the research gate command with a missing data dir', (t) => {
  const project = makeTempDir(t);
  const plugin = { root: PLUGIN, dataDir: join(makeTempDir(t), 'missing') };
  const payload = toWritePayload(project, { agent_id: 'a1', agent_type: RESEARCH_WRITER });
  const answer = runWrite(RESEARCH_GATE_COMMAND, plugin, { shell: SH, payload, project });

  assert.equal(answer.status, 0);
  assert.equal(readAnswerDecision(answer), 'deny');
});

// A p the environment exports would carry the payload into the environment
// of run.sh, which a payload past the limit of arguments stops from starting.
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
// JSON object and is not one passes with no line in the error log, where the
// gate alone logs its failure.
test('passes a payload that opens a JSON object and is not one with no log line', (t) => {
  const project = makeTempDir(t);
  const record = join(makeTempDir(t), 'record');
  const answer = runWrite(RESEARCH_GATE_COMMAND, makeRecordingPlugin(t, record), {
    shell: 'bash',
    payload: '{not json',
    project,
  });

  assert.deepEqual(answer, { status: 0, stdout: '', stderr: '', log: '' });
  assert.equal(existsSync(record), false);
});

// The step turns xtrace and allexport off before it reads stdin, so the
// payload reaches no trace and no log, and run.sh starts with a payload past
// the limit of arguments.
for (const option of PAYLOAD_OPTIONS) {
  for (const shell of ['bash', SH, ZSH]) {
    test(`answers the writer's large Write as the gate alone with ${ option } on under ${
      shell }`, {
      skip: shell === ZSH && !hasZsh,
    }, (t) => {
      const project = makeTempDir(t);
      const payload = toWritePayload(
        project,
        { agent_id: 'a1', agent_type: RESEARCH_WRITER },
        `${ PRIVATE_TEXT }\n${ ARGUMENTS_LIMIT_CONTENT }`,
      );
      const answer = runWrite(RESEARCH_GATE_COMMAND, { root: PLUGIN, dataDir: makeTempDir(t) }, {
        shell,
        payload,
        project,
        option,
      });
      const alone = runWrite(GATE_ALONE_COMMAND, { root: PLUGIN, dataDir: makeTempDir(t) }, {
        shell: 'bash',
        payload,
        project,
      });

      assert.deepEqual(answer, alone);
      assert.equal(`${ answer.stderr }${ answer.log ?? '' }`.includes(PRIVATE_TEXT), false);
    });
  }
}

// A cat that reads part of stdin and fails leaves the gate a payload it
// cannot judge, so the command blocks the call itself and never passes it.
for (const shell of ['bash', SH, ZSH]) {
  test(`blocks the writer's Write naming the failed read when cat reads part of it under ${
    shell }`, { skip: shell === ZSH && !hasZsh }, (t) => {
    const payload = JSON.stringify({
      session_id: 'session-1',
      tool_name: 'Write',
      tool_input: { file_path: '/r/a.md', content: 'x' },
      agent_type: RESEARCH_WRITER,
    });
    const answer = runWrite(RESEARCH_GATE_COMMAND, { root: PLUGIN, dataDir: makeTempDir(t) }, {
      shell,
      payload,
      project: makeTempDir(t),
      env: { PATH: makeShortCatPath(t) },
    });

    assert.deepEqual(answer, { status: 2, stdout: '', stderr: FAILED_READ_MESSAGE, log: '' });
  });
}

test('hands stdin on to the gate when no cat is on PATH', (t) => {
  const payload = JSON.stringify({
    session_id: 'session-1',
    tool_name: 'Write',
    tool_input: { file_path: '/r/a.md', content: 'x' },
    agent_type: RESEARCH_WRITER,
  });
  const script = 'IFS= read -r l\nprintf \'%s\' "$l"\n';

  for (const shell of ['bash', SH, ...hasZsh ? [ZSH] : []]) {
    const plugin = makeFailingPlugin(t, makeTempDir(t), script);
    const answer = runWrite(RESEARCH_GATE_COMMAND, plugin, {
      shell,
      payload,
      project: makeTempDir(t),
      env: { PATH: makeNoCatPath(t) },
    });

    assert.equal(answer.stdout, payload, shell);
  }
});

// A PATH with no cat: links to the shells and to node alone.
function makeNoCatPath(t: TestContext): string {
  const bin = makeTempDir(t);

  for (const name of ['bash', 'zsh', 'node']) {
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

// Each subagent start runs through the registered command and through the
// contract hook alone: the answers match, and the shell answers alone.
for (const shell of ['bash', SH, ZSH]) {
  test(`answers a subagent start as the contract hook alone does under ${ shell }`, {
    skip: shell === ZSH && !hasZsh,
  }, (t) => {
    const record = join(makeTempDir(t), 'record');
    const answer = runSubagentStart(t, CONTRACT_COMMAND, {
      root: makeContractPlugin(t, record),
      shell,
    });
    const alone = runSubagentStart(t, CONTRACT_ALONE_COMMAND, { root: PLUGIN, shell: 'bash' });

    assert.deepEqual(answer, alone);
    assert.equal(alone.status, 0);
    assert.match(alone.stdout, /"hookEventName":"SubagentStart".*within 12000 characters/);
    assert.equal(existsSync(record), false);
  });
}

// A payload past a pipe buffer is read whole before the answer: with all but
// its last byte written, the step has printed nothing, and once the last byte
// is written and stdin closed, writing it has not failed and the answer is
// the hook alone's answer to a small start. The hook alone reads no stdin, so
// a write that large fails against it.
test('reads a subagent start larger than a pipe buffer before it answers', async (t) => {
  const payload = JSON.stringify({ hook_event_name: 'SubagentStart', pad: LARGE_CONTENT });
  const answer = await runSubagentStartPiped(t, CONTRACT_COMMAND, {
    root: PLUGIN,
    shell: SH,
    payload,
  });
  const alone = runSubagentStart(t, CONTRACT_ALONE_COMMAND, { root: PLUGIN, shell: 'bash' });

  assert.deepEqual(answer, { ...alone, stdoutBeforeLastByte: '' });
});

// A node that cannot start, here none on PATH, no longer keeps the contract
// from a subagent: the shell reads the payload with cat and prints the
// contract where the hook alone, under the same PATH, exits 2 with run.sh's
// line that node is not found and how to install it.
test('gives a subagent the contract from the shell with no node on PATH', (t) => {
  const env = { PATH: makeNoNodePath(t) };
  const answer = runSubagentStart(t, CONTRACT_COMMAND, { root: PLUGIN, shell: SH, env });
  const alone = runSubagentStart(t, CONTRACT_ALONE_COMMAND, {
    root: PLUGIN,
    shell: SH,
    env,
    stdin: 'null',
  });

  assert.deepEqual(answer, { status: 0, stdout: `${ renderContract() }\n`, stderr: '' });
  assert.deepEqual([alone.status, alone.stdout], [2, '']);
  assert.match(alone.stderr, /^yapus run\.sh: node not found; install Node /);
});

// A PATH with no node: links to the shells, to cat and to the dirname run.sh
// finds its own directory with.
function makeNoNodePath(t: TestContext): string {
  const bin = makeTempDir(t);

  for (const name of ['bash', 'zsh', 'cat', 'dirname']) {
    const found = spawnSync('/bin/sh', ['-c', `command -v ${ name }`], { encoding: 'utf8' });

    if (found.status === 0) {
      symlinkSync(found.stdout.trim(), join(bin, name));
    }
  }

  return bin;
}

// Under errexit a failed read would end the shell before the print, so the
// step goes on past a cat that fails on a closed stdin and past no cat on
// PATH, and answers as the hook alone, which reads no stdin.
for (const shell of ['bash', SH, ZSH]) {
  test(`answers a start as the contract hook alone with errexit on and stdin closed under ${
    shell }`, { skip: shell === ZSH && !hasZsh }, (t) => {
    const answer = runSubagentStart(t, CONTRACT_COMMAND, {
      root: PLUGIN,
      shell,
      option: 'errexit',
      stdin: 'closed',
    });
    const alone = runSubagentStart(t, CONTRACT_ALONE_COMMAND, { root: PLUGIN, shell: 'bash' });

    assert.deepEqual(answer, alone);
  });

  test(`answers a start as the contract hook alone with errexit on and no cat on PATH under ${
    shell }`, { skip: shell === ZSH && !hasZsh }, (t) => {
    const answer = runSubagentStart(t, CONTRACT_COMMAND, {
      root: PLUGIN,
      shell,
      option: 'errexit',
      stdin: 'null',
      env: { PATH: makeNoCatPath(t) },
    });
    const alone = runSubagentStart(t, CONTRACT_ALONE_COMMAND, { root: PLUGIN, shell: 'bash' });

    assert.deepEqual(answer, alone);
  });
}

// The step turns xtrace off before it reads stdin, as every shell step does,
// so no trace of the step reaches stderr and the answer is the hook alone's.
for (const shell of ['bash', SH, ZSH]) {
  test(`answers a subagent start as the contract hook alone with xtrace on under ${ shell }`, {
    skip: shell === ZSH && !hasZsh,
  }, (t) => {
    const answer = runSubagentStart(t, CONTRACT_COMMAND, {
      root: PLUGIN,
      shell,
      option: 'xtrace',
    });
    const alone = runSubagentStart(t, CONTRACT_ALONE_COMMAND, { root: PLUGIN, shell: 'bash' });

    assert.deepEqual(answer, alone);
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

// The text as one word a POSIX shell reads back as the text.
function quoteForShell(text: string): string {
  return `'${ text.replaceAll('\'', '\'\\\'\'') }'`;
}

// A plugin whose runtime/run.sh notes each run in the record file and runs
// the repository's run.sh.
function makeContractPlugin(t: TestContext, record: string): string {
  const root = makeTempDir(t);

  mkdirSync(join(root, 'runtime'));
  writeFileSync(
    join(root, 'runtime', 'run.sh'),
    `echo run >>'${ record }'\nexec bash '${ join(ROOT, 'hooks', 'run.sh') }' "$@"\n`,
  );

  return root;
}

// How a SubagentStart command runs: the plugin root, the shell, variables
// added to the environment, the payload, SUBAGENT_START unless given, a
// shell option the shell starts with, and, in place of the payload, a stdin
// that is closed or /dev/null.
interface SubagentStart {
  readonly root: string;
  readonly shell: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly payload?: string;
  readonly option?: string;
  readonly stdin?: 'closed' | 'null';
}

// A SubagentStart command run as the start says, with a data dir of its own;
// the payload must reach it whole.
function runSubagentStart(
  t: TestContext,
  command: string,
  start: SubagentStart,
): Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr'> {
  const { root, shell, env, payload = SUBAGENT_START, option, stdin } = start;
  const options = option === undefined ? [] : ['-o', option];
  const shellArgs = [...options, '-c', command];
  // For a closed stdin, /bin/sh closes its own and runs the shell in its place.
  const [file, args] = stdin === 'closed'
    ? ['/bin/sh', ['-c', 'exec "$@" <&-', 'sh', shell, ...shellArgs]]
    : [shell, shellArgs];
  const { error, status, stdout, stderr } = spawnSync(file, args, {
    encoding: 'utf8',
    env: { ...process.env, ...env, CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: makeTempDir(t) },
    ...stdin === undefined ? { input: payload } : { stdio: ['ignore', 'pipe', 'pipe'] },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.equal(error, undefined);

  return { status, stdout, stderr };
}

// A SubagentStart command run as runSubagentStart runs it, but as Claude Code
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
  command: string,
  start: SubagentStart,
): Promise<PipedAnswer> {
  const { root, shell, env, payload = SUBAGENT_START, option } = start;
  const options = option === undefined ? [] : ['-o', option];
  const child = spawn(shell, [...options, '-c', command], {
    env: { ...process.env, ...env, CLAUDE_PLUGIN_ROOT: root, CLAUDE_PLUGIN_DATA: makeTempDir(t) },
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

// A plugin whose runtime/run.sh notes each run in the record file and runs
// the repository's run.sh, with a data dir of its own.
function makeRecordingPlugin(t: TestContext, record: string): Plugin {
  const root = makeTempDir(t);

  mkdirSync(join(root, 'runtime'));
  writeFileSync(
    join(root, 'runtime', 'run.sh'),
    `echo run >>'${ record }'\nexec bash '${ join(ROOT, 'hooks', 'run.sh') }' "$@"\n`,
  );

  return { root, dataDir: makeTempDir(t) };
}

// How a Write command runs: the shell, the payload as stdin, the project as
// the session's directory, variables added to the environment and a shell
// option the shell starts with.
interface Write {
  readonly shell: string;
  readonly payload: string;
  readonly project: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly option?: string;
}

// A Write command run as the write says.
function runWrite(command: string, plugin: Plugin, write: Write): Answer {
  const { shell, payload, project, env, option } = write;
  const options = option === undefined ? [] : ['-o', option];
  const commandRun = spawnSync(shell, [...options, '-c', command], {
    encoding: 'utf8',
    env: {
      ...process.env,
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
  return spawnSync(shell, ['-c', command], {
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: plugin.root, CLAUDE_PLUGIN_DATA: plugin.dataDir },
    input: '',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
