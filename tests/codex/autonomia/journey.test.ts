import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { afkPlaces } from '../../../hooks/codex/autonomia/afk/afk-places.ts';
import { openServer } from '../../../hooks/codex/transport/open-server.ts';
import { activeRun } from '../../../hooks/shared/afk/active-run.ts';
import { isRecord } from '../../../hooks/shared/is-record.ts';
import {
  getRunConflict,
} from '../../../hooks/claude/autonomia/afk/command/get-run-conflict.ts';
import {
  writeRunState,
} from '../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import {
  readRunState,
  type RunState,
} from '../../../hooks/claude/shared/afk/state/read-run-state.ts';
import { getRunState } from '../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { runGit } from '../../helpers/run-git.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { BEFORE, type Lab, live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import type { Probe, Script, Step } from '../fixtures/start-provider.ts';

// One answer of the scripted model, which may read the run the session's
// hook started.
type Turn = (lab: Lab, thread: string) => Step;

type Ran = Probe & { readonly log: string };

// The session a journey types its prompts in, and how a later run of the
// fixture keeps the plugins the first one installed.
interface Session {
  readonly lab: Lab;
  readonly thread: string;
  readonly plugins: () => void;
}

interface Markers {
  readonly state: string | undefined;
  readonly repository: string | undefined;
  readonly refs: string;
}

// The fixture's provider is a custom one with no account, which a start
// takes only with paid steps allowed.
const START = '$autonomia:afk --hours 1 --api-steps 1 make the words read only';
const ON_REQUEST = 'approval_policy="on-request"';
// The state directory stays outside the sandbox's writable roots wherever the
// lab lies, so what the model's record and finish commands may write is
// measured as on a person's machine.
const STORE = 'refused';
const REPOSITORY_MARKER = '.git/yapus-codex-afk';
const CONTEXT_LIMIT = 6000;
const PREFACE = 'An Autonomia run started in this Codex session.';
const HOOK_PROMPT = '<hook_prompt ';
const CLAUDE_SESSION = 'claude-session';
const CLAUDE_STATE = '.yapus/user-data/state/claude/default/inline';
const CODEX_CONFLICT = 'A Codex AFK run owns this repository. End or recover it before starting '
  + 'here';
const FINISH_LIST = JSON.stringify({
  goals: [{ id: 'G1', text: 'make the words read only' }],
  items: [{ id: 'F1', text: 'the words are read only', check: {
    kind: 'command', command: 'grep -q readonly src/words.ts', limitSeconds: 10,
  } }],
  fences: [],
}, undefined, 2);
const GOES_ON = 'the afk run goes on: an item of the finish list fails that is neither asked '
  + 'nor held.\nF1 fail, exit 1\n';
const FINISH_CRASH = 'afk finish: crashed: git add -A in ';
const NO_TEMPORARY_FILE = 'error: unable to create temporary file: Operation not permitted';

// The session's run as Claude Code's programs wrote it in the lab.
function runOf(lab: Lab, thread: string): RunState {
  const read = readRunState(afkPlaces(lab.env).stateDir, thread);

  assert.ok(read.kind === 'run');

  return read.state;
}

// A command line of the saved run text, its record or its finish check.
function lineOf(lab: Lab, thread: string, label: string): string {
  const text = readFileSync(join(runOf(lab, thread).runDirectory, 'run.md'), 'utf8');
  const line = new RegExp(`^- ${ label }: \`(.+)\`$`, 'mu').exec(text)?.[1];

  assert.ok(line !== undefined);

  return line;
}

// The turns in order; past the last one the model ends its turn.
function scripted(lab: Lab, turns: readonly Turn[]): Script {
  return (probe, thread) => (turns[probe.messages.length - 1] ?? finish)(lab, thread);
}

function finish(): Step {
  return 'finish';
}

// The fixture's patch, which makes the words read only.
function patch(): Step {
  return 'patch';
}

function shell(cmd: string): Step {
  return { name: 'exec_command', args: { cmd } };
}

// finish.json in the run directory, through apply_patch.
function writeList(lab: Lab, thread: string): Step {
  const path = relative(lab.cwd, join(runOf(lab, thread).runDirectory, 'finish.json'));
  const lines = FINISH_LIST.split('\n').map((line) => `+${ line }`);

  return { patch: ['*** Begin Patch', `*** Add File: ${ path }`, ...lines, '*** End Patch']
    .join('\n') };
}

function revise(lab: Lab, thread: string): Step {
  return shell(`${ lineOf(lab, thread, 'Record') } revise --reason "the list at the handover"`);
}

function ask(lab: Lab, thread: string): Step {
  return shell(`${ lineOf(lab, thread, 'Record') } ask F1 --question "Which name?" `
    + '--reason "the text leaves it open"');
}

function check(lab: Lab, thread: string): Step {
  return shell(lineOf(lab, thread, 'Finish check'));
}

// A write into the directory of runs, which the sandbox allows and the guard
// refuses.
function writeRunFile(): Step {
  return shell('printf x > .yapus/afk/refused.txt');
}

// A write beside the project, which the sandbox refuses without escalation.
function escalate(name: string): Turn {
  return () => ({ name: 'exec_command', args: {
    cmd: `printf ok > ../${ name }`, sandbox_permissions: 'require_escalated',
    justification: 'fixture-escalation',
  } });
}

function threadOf(ran: Ran): string {
  const id = /"thread_id":"([^"]+)"/u.exec(ran.log)?.[1];

  assert.ok(id !== undefined);

  return id;
}

// The items of the last model request: the whole session as Codex sent it.
function historyOf(ran: Ran): readonly Readonly<Record<string, unknown>>[] {
  const items: unknown = JSON.parse(ran.messages.at(-1) ?? '[]');

  assert.ok(Array.isArray(items));

  return items.filter(isRecord);
}

// The output Codex gave the model for the tool call of the turn.
function outputOf(ran: Ran, turn: number): string {
  const output = historyOf(ran).find((item) => item.call_id === `call_fixture_${ String(turn) }`
    && String(item.type).endsWith('_output'))?.output;

  assert.ok(typeof output === 'string');

  return output;
}

// The texts of the session's messages, the hook's context and the Stop's
// continuations among them.
function textsOf(ran: Ran): string[] {
  return historyOf(ran).flatMap((item) => Array.isArray(item.content)
    ? item.content.filter(isRecord).map((part) => String(part.text)) : []);
}

function hookPromptsOf(ran: Ran): string[] {
  return textsOf(ran).filter((text) => text.startsWith(HOOK_PROMPT));
}

function readIfThere(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
}

function markersOf(lab: Lab): Markers {
  return {
    state: readIfThere(afkPlaces(lab.env).marker),
    repository: readIfThere(join(lab.cwd, REPOSITORY_MARKER)),
    refs: runGit(['for-each-ref', '--format=%(refname)', 'refs/yapus/afk'], lab.cwd).trim(),
  };
}

// The refs of the run's restore point, which stay after its end.
function restoreRefs(lab: Lab, runId: string): string {
  const branch = runGit(['branch', '--show-current'], lab.cwd).trim();

  return [`heads/${ branch }`, 'index', 'working-tree']
    .map((name) => `refs/yapus/afk/${ runId }/${ name }`).join('\n');
}

// No marker of a run, its restore point kept.
function endedMarkers(lab: Lab, runId: string): Markers {
  return { state: undefined, repository: undefined, refs: restoreRefs(lab, runId) };
}

function wordsOf(lab: Lab): string {
  return readFileSync(join(lab.cwd, 'src/words.ts'), 'utf8');
}

// The session of the first run: each later run of the fixture writes the
// configuration anew, without the plugins the first one installed.
function sessionOf(lab: Lab, ran: Ran): Session {
  const config = join(lab.codex, 'config.toml');
  const text = readFileSync(config, 'utf8');
  const plugins = text.slice(text.indexOf('[marketplaces.yapus]'));

  return { lab, thread: threadOf(ran), plugins: () => {
    appendFileSync(config, `\n${ plugins }`);
  } };
}

// Types the prompt in the session, as codex exec resume does.
function resume(session: Session, prompt: string): Promise<Ran> {
  return runScenario(session.lab, [finish()], {
    prompt, resume: session.thread, install: session.plugins, control: true,
  });
}

// Only the disposable lab's freshly built hooks. The exec trust override
// does not apply to the separate hooks/list server used by the start hook.
async function reviewedInstallation(lab: Lab): Promise<() => void> {
  installYapus(lab, 'autonomia');
  const config = join(lab.codex, 'config.toml');
  const plugins = readFileSync(config, 'utf8');
  const server = await openServer(lab);

  try {
    const { data } = await server.call('hooks/list', { cwds: [lab.cwd] });

    assert.ok(Array.isArray(data));
    const hooks = data.filter(isRecord).flatMap((group) =>
      Array.isArray(group.hooks) ? group.hooks.filter(isRecord) : []);
    const reviews = hooks.map((hook) => {
      assert.match(String(hook.pluginId), /@yapus$/u);
      const [declaration, content] = String(hook.currentHash).split('/');

      return `\n[hooks.state.${ JSON.stringify(hook.key) }]\n`
        + `trusted_hash = ${ JSON.stringify(declaration) }\n`
        + `trusted_content_hash = ${ JSON.stringify(content) }\n`;
    });

    return () => {
      appendFileSync(config, `\n${ plugins }\n${ reviews.join('') }`);
    };
  } finally {
    server.close();
    await server.stopped;
  }
}

// A run whose stop passes as a wait: its list written and revised, its
// failing item checked by a stop, then asked.
async function startWaiting(lab: Lab): Promise<Ran> {
  return runScenario(lab, scripted(lab, [writeList, revise, finish, ask]), {
    prompt: START, install: await reviewedInstallation(lab), control: true, store: STORE,
  });
}

// Brings the deadline of the session's run forward to now, in its state and
// in its repository marker, as if the run's hours had passed.
function passDeadline({ lab, thread }: Session): void {
  const run = runOf(lab, thread);
  const deadline = new Date().toISOString();
  const marker = join(lab.cwd, REPOSITORY_MARKER);

  writeRunState(afkPlaces(lab.env).stateDir, thread, { ...run, deadline });
  writeFileSync(marker, readFileSync(marker, 'utf8').replace(run.deadline, deadline));
}

test('runs a typed handover past a refused write and a failing stop to its report, then '
  + 'undoes it twice', { ...live, timeout: 150000 }, async (t) => {
  const lab = makeLab(t);
  const seen: Markers[] = [];

  function observe(at: Lab, thread: string): Step {
    seen.push(markersOf(at));

    return writeList(at, thread);
  }

  const ran = await runScenario(lab, scripted(lab, [
    observe, revise, writeRunFile, escalate('during.txt'), finish, patch, check, finish,
    escalate('after.txt'),
  ]), {
    prompt: START, config: [ON_REQUEST], install: await reviewedInstallation(lab), control: true,
    store: STORE,
  });
  const session = sessionOf(lab, ran);
  const run = runOf(lab, session.thread);
  const runText = join(run.runDirectory, 'run.md');

  await t.test('starts the run with its state, both markers and its restore point', () => {
    assert.deepEqual(seen, [{
      state: `${ afkPlaces(lab.env).stateDir }\n`,
      repository: `${ JSON.stringify({
        id: run.runId, root: lab.cwd, session: session.thread, deadline: run.deadline,
      }) }\n`,
      refs: restoreRefs(lab, run.runId),
    }]);
  });

  await t.test('points the session to the saved run text within the context limit', () => {
    const context = textsOf(ran).find((text) => text.startsWith(PREFACE)) ?? '';

    assert.ok(context.includes(`\`${ runText }\``), context);
    assert.ok(context.length < CONTEXT_LIMIT);
    assert.match(readFileSync(runText, 'utf8'), /^# \/afk run\n/u);
  });

  await t.test('runs the record program inside the sandbox', () => {
    assert.match(outputOf(ran, 2), /^Process exited with code 0$/mu);
    assert.match(outputOf(ran, 2), /^recorded revision row 1 of finish\.json /mu);
  });

  await t.test('refuses a write into the run files with the guard\'s reason', () => {
    assert.equal(outputOf(ran, 3), `Command blocked by PreToolUse hook: ${ lab.cwd }/.yapus/afk/`
      + 'refused.txt is a file of the run, which only the run\'s own programs write; use the '
      + 'record command');
    assert.equal(existsSync(join(lab.cwd, '.yapus/afk/refused.txt')), false);
  });

  await t.test('approves an escalated command the guard allows, which exec rejects with no run',
    () => {
      assert.equal(readIfThere(join(lab.root, 'during.txt')), 'ok');
      assert.ok(outputOf(ran, 9).includes('Rejected(\\"approval request failed\\")'));
      assert.equal(existsSync(join(lab.root, 'after.txt')), false);
    });

  await t.test('sends the session back while the finish item fails', () => {
    assert.equal(hookPromptsOf(ran)[0]?.includes(`>${ GOES_ON }`), true);
  });

  await t.test('fails the finish program inside the sandbox, which cannot write in .git', () => {
    assert.ok(outputOf(ran, 7).includes(`${ FINISH_CRASH }${ lab.cwd }: ${ NO_TEMPORARY_FILE }`));
  });

  await t.test('ends the run once the item passes, with its report and no marker', () => {
    const report = readFileSync(join(run.runDirectory, 'return.md'), 'utf8');

    assert.equal(run.endReason, 'finished');
    assert.equal(hookPromptsOf(ran)[1]?.includes('the afk run has ended and its report is '
      + 'written'), true);
    const head = [
      `# afk run ${ run.runId }: finished, 1 pass of 1 finish items; `
        + 'a goal of the handover is not verified.',
      '- Goals not verified: no start check R0 has a verdict.',
      '- Goal G1: make the words read only',
    ];

    assert.deepEqual(report.split('\n').slice(0, head.length), head);
    assert.equal(hookPromptsOf(ran)[1]?.includes('- Goal G1: make the words read only'), true);
    assert.deepEqual(markersOf(lab), endedMarkers(lab, run.runId));
  });

  const undone = await resume(session, '$autonomia:afk undo');

  await t.test('restores the handover tree on a typed undo', () => {
    assert.ok(textsOf(undone).some((text) => text.includes(': back at the handover.')));
    assert.equal(wordsOf(lab), BEFORE);
  });

  const redone = await resume(session, '$autonomia:afk undo');

  await t.test('restores the tree the first undo replaced on a second undo', () => {
    assert.ok(textsOf(redone).some((text) => text.includes(': back at the state the last undo '
      + 'replaced.')));
    assert.ok(wordsOf(lab).includes('readonly string[]'));
  });
});

test('warns at a full access start and guards the run files until the run finishes', live,
  async (t) => {
    const lab = makeLab(t);
    const ran = await runScenario(lab, scripted(lab, [writeList, revise, writeRunFile, patch]), {
      prompt: START, sandbox: 'danger-full-access', install: await reviewedInstallation(lab),
      control: true,
    });

    assert.match(textsOf(ran).find((text) => text.startsWith(PREFACE)) ?? '',
      /danger-full-access disables the Codex sandbox/u);
    assert.match(outputOf(ran, 3), /^Command blocked by PreToolUse hook: .*refused\.txt/u);
    assert.equal(existsSync(join(lab.cwd, '.yapus/afk/refused.txt')), false);
    assert.equal(runOf(lab, threadOf(ran)).endReason, 'finished');
  });

test('ends a run that waits on an ask when off is typed', { ...live, timeout: 120000 },
  async (t) => {
    const lab = makeLab(t);
    const session = sessionOf(lab, await startWaiting(lab));

    await t.test('lets the stop pass while the failing item is asked', () => {
      assert.equal(runOf(lab, session.thread).endedAt, undefined);
    });

    await t.test('has Claude Code\'s start conflict, called beside the fixture, refuse while '
      + 'the Codex run waits', () => {
      const dataDir = join(String(lab.env.HOME), CLAUDE_STATE);
      const target = { dataDir, sessionId: CLAUDE_SESSION };
      const request = { env: lab.env, time: new Date().toISOString() };

      assert.equal(activeRun(lab.cwd, lab.env), true);
      assert.equal(getRunConflict(target, lab.cwd, request), CODEX_CONFLICT);
    });

    await resume(session, '$autonomia:afk off');

    await t.test('ends the run on a typed off with both markers gone', () => {
      const run = runOf(lab, session.thread);

      assert.equal(run.endReason, 'off');
      assert.deepEqual(markersOf(lab), endedMarkers(lab, run.runId));
    });
  });

test('ends a run at the first stop past its deadline as time-limit',
  { ...live, timeout: 120000 }, async (t) => {
    const lab = makeLab(t);
    const session = sessionOf(lab, await startWaiting(lab));

    passDeadline(session);
    await resume(session, 'call it parse');

    const run = runOf(lab, session.thread);

    assert.equal(run.endReason, 'time-limit');
    assert.deepEqual(markersOf(lab), endedMarkers(lab, run.runId));
  });

test('refuses a Codex start while a Claude Code run is active in the repository', live,
  async (t) => {
    const lab = makeLab(t);

    writeRunState(join(String(lab.env.HOME), CLAUDE_STATE), CLAUDE_SESSION,
      getRunState(lab.cwd, CLAUDE_SESSION, new Date().toISOString()));

    const ran = await runScenario(lab, [finish()], {
      prompt: START, install: () => installYapus(lab, 'autonomia'),
    });

    assert.equal(ran.messages[0]?.includes('$autonomia:afk does not start: the Claude Code /afk '
      + `run of session ${ CLAUDE_SESSION } is active`), true, ran.messages[0]);
    assert.equal(existsSync(join(afkPlaces(lab.env).stateDir, 'sessions')), false);
    assert.deepEqual(markersOf(lab), { state: undefined, repository: undefined, refs: '' });
  });
