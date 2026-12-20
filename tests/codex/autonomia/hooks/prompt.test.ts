import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type * as Prompt from '../../../../hooks/codex/autonomia/afk/prompt/answer-prompt.ts';
import type * as Stop from '../../../../hooks/codex/autonomia/afk/stop/answer-stop.ts';
import { buildMarket } from '../../../../hooks/codex/package/build-market.ts';
import { appendDecisionRow } from '../../../../hooks/shared/decisions/append-decision-row.ts';
import {
  readSessionRun,
  type SessionRun,
} from '../../../../hooks/codex/autonomia/afk/read-session-run.ts';
import { reserve } from '../../../../hooks/codex/orchestra/jobs/ledger.ts';
import { handleEvent } from '../../../../hooks/codex/session/run-hook.ts';
import { type Hook, readHook } from '../../../../hooks/codex/session/read-hook.ts';
import { grantRoots } from '../../../../hooks/codex/package/store-roots.ts';
import { readDecisionRows } from '../../../../hooks/shared/decisions/read-decision-rows.ts';
import { activeRun } from '../../../../hooks/shared/afk/active-run.ts';
import { getRunName } from '../../../../hooks/shared/afk/get-run-directory.ts';
import type { Fields } from '../../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../../hooks/shared/files/write-record.ts';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import { readLimit } from '../../../../hooks/shared/settings/read-limit.ts';
import {
  codexStateRoot, decisionsDirectory,
} from '../../../../hooks/shared/store/layout/machine-store.ts';
import {
  getRunConflict,
} from '../../../../hooks/claude/autonomia/afk/command/get-run-conflict.ts';
import {
  appendRunRow,
} from '../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import {
  writeRunState,
} from '../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import {
  readRunRows,
} from '../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import {
  readRunState,
} from '../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import { getRunState } from '../../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { makeTempFiles } from '../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../helpers/run-git.ts';

const SESSION = 'codex-session';
const CLAUDE_SESSION = 'claude-session';
const DEAD_SESSION = 'dead-session';
const HOUR_MS = 60 * 60 * 1000;
const EXECUTABLE = 0o755;
const CONTEXT_LIMIT = 6000;
const REPOSITORY_MARKER = '.git/yapus-codex-afk';
const STATE_MARKER = 'afk-active';
const AUTH_STATUS = '{"authMethod":"claude.ai","apiProvider":"firstParty"}';
const TURN_CONTEXT = JSON.stringify({
  timestamp: '2026-12-20T08:00:00.000Z', ordinal: 3, type: 'turn_context',
  payload: { approval_policy: 'on-request', sandbox_policy: { type: 'workspace-write' } },
});
// The input Codex gives a session started by codex exec --ephemeral.
const EPHEMERAL: unknown = JSON.parse('{"transcript_path":null}');
const CODEX_CONFLICT = 'A Codex AFK run owns this repository. End or recover it before starting '
  + 'here';

// Run the same command template and report programs that the market ships.
const TEMP = mkdtempSync(join(tmpdir(), 'afk-market-'));
const MARKET = join(TEMP, 'market');
const AFK = join(MARKET, 'plugins/autonomia/hooks/codex/autonomia/afk');

after(() => {
  rmSync(TEMP, { recursive: true, force: true });
});
buildMarket(MARKET);

function isPrompt(program: unknown): program is typeof Prompt {
  return isRecord(program) && typeof program.answerPrompt === 'function';
}

function isStop(program: unknown): program is typeof Stop {
  return isRecord(program) && typeof program.answerStop === 'function';
}

const PROMPT: unknown = await import(join(AFK, 'prompt/answer-prompt.ts'));
const STOP: unknown = await import(join(AFK, 'stop/answer-stop.ts'));

assert.ok(isPrompt(PROMPT));
assert.ok(isStop(STOP));
const { answerPrompt } = PROMPT;
const { answerStop } = STOP;

// A repository whose tracked.txt holds start, a home, a claude on PATH that
// reports a subscription, and a transcript under workspace-write.
interface Place {
  readonly session: string;
  readonly repo: string;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly transcript: string;
}

function makePlace(t: TestContext): Place {
  const repo = realpathSync(makeTempFiles(t, [{ path: 'tracked.txt', text: 'start\n' }]));
  const home = realpathSync(makeTempDir(t));
  const bin = makeTempDir(t);
  const transcript = join(home, 'rollout.jsonl');

  runGit(['add', '--all'], repo);
  runGit(['commit', '--quiet', '--message', 'start'], repo);
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
if [ "$1" = "-p" ]; then touch "$HOME/usage"; fi
printf '%s\\n' '${ AUTH_STATUS }'
`);
  chmodSync(join(bin, 'claude'), EXECUTABLE);
  writeFileSync(transcript, `${ TURN_CONTEXT }\n`);

  return {
    session: SESSION, repo, home, transcript,
    env: { HOME: home, PATH: `${ bin }:${ process.env.PATH ?? '' }` },
  };
}

function makeHook(place: Place, prompt: string, input: Fields): Hook {
  return {
    env: place.env,
    input: {
      session_id: place.session, hook_event_name: 'UserPromptSubmit', turn_id: 'turn-1',
      cwd: place.repo, prompt, transcript_path: place.transcript, permission_mode: 'default',
      ...input,
    },
    plugin: 'autonomia', version: '2.1.0', dependencies: [], root: place.repo, home: place.home,
    session: place.session, event: 'UserPromptSubmit', initial: place.repo,
    runtime: join(place.home, 'runtime'),
  };
}

// The answer to a prompt typed in the session, on a ChatGPT sign-in unless
// another account kind is given.
function type(
  place: Place,
  prompt: string,
  options: { readonly input?: Fields; readonly account?: string } = {},
): Promise<Fields | undefined> {
  const kind = options.account ?? 'chatgpt';

  return answerPrompt(makeHook(place, prompt, options.input ?? {}), () => Promise.resolve(kind),
    () => Promise.resolve(undefined));
}

function withContextusOnly(place: Place, prompt: string) {
  const hook = readHook(makeHook(place, prompt, {}).input, {
    ...place.env, PLUGIN_ROOT: join(MARKET, 'plugins/autonomia'),
  });

  writeRecord(join(hook.runtime, 'contextus/active.json'), {
    format: 1, initial: hook.initial, epoch: 'epoch',
  });

  return handleEvent(hook, (input) => answerPrompt(input));
}

function stateDir(place: Place): string {
  return codexStateRoot(place.env);
}

function readRun(place: Place): SessionRun {
  const read = readSessionRun(stateDir(place), place.session);

  assert.ok(read.kind === 'active' || read.kind === 'ended');

  return read.run;
}

function readMarker(place: Place): unknown {
  return JSON.parse(readFileSync(join(place.repo, REPOSITORY_MARKER), 'utf8'));
}

function writeMarker(place: Place, owner: Fields): void {
  writeFileSync(join(place.repo, REPOSITORY_MARKER), `${ JSON.stringify(owner) }\n`);
}

function readTracked(place: Place): string {
  return readFileSync(join(place.repo, 'tracked.txt'), 'utf8');
}

// A Claude Code run of CLAUDE_SESSION in the repository, started hours ago
// with a deadline 12 hours after its start; returns its state directory.
function writeClaudeRun(place: Place, hoursAgo: number): string {
  const claudeDir = join(place.home, '.yapus/user-data/state/claude/default/inline');
  const startedAt = new Date(Date.now() - hoursAgo * HOUR_MS).toISOString();

  writeRunState(claudeDir, CLAUDE_SESSION, getRunState(place.repo, CLAUDE_SESSION, startedAt));

  return claudeDir;
}

// The repository marker of a Codex session that died during its run: the run
// started 13 hours ago and holds no end, so only its deadline, an hour past,
// makes the marker stale.
function markDeadRun(place: Place): void {
  const startedAt = new Date(Date.now() - 13 * HOUR_MS).toISOString();
  const state = getRunState(place.repo, DEAD_SESSION, startedAt);

  writeRunState(stateDir(place), DEAD_SESSION, state);
  writeMarker(place, {
    id: state.runId, root: place.repo, session: DEAD_SESSION, deadline: state.deadline,
  });
}

function getContext(answer: Fields | undefined): string {
  const output = answer?.hookSpecificOutput;

  assert.ok(typeof output === 'object' && output !== null && 'additionalContext' in output);
  assert.ok(typeof output.additionalContext === 'string');

  return output.additionalContext;
}

function getMessage(answer: Fields | undefined): string {
  assert.ok(typeof answer?.systemMessage === 'string');

  return answer.systemMessage;
}

// A run started, its tracked file changed by its work, and ended by off.
async function runAndEnd(place: Place): Promise<void> {
  await type(place, '$autonomia:afk --hours 1 change the file');
  writeFileSync(join(place.repo, 'tracked.txt'), 'run\n');
  await type(place, '$autonomia:afk off');
}

test('starts a run with its state, both markers and its restore point', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk --hours 1 finish the parser');

  const run = readRun(place);
  const refs = runGit(['for-each-ref', '--format=%(refname)', `refs/yapus/afk/${ run.runId }`],
    place.repo);

  const marker = readFileSync(join(stateDir(place), STATE_MARKER), 'utf8');

  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'active');
  assert.equal(marker, `${ stateDir(place) }\n`);
  assert.notEqual(refs.trim(), '');
  assert.deepEqual(readMarker(place), {
    id: run.runId, root: place.repo, session: SESSION, deadline: run.deadline,
  });
});

test('points the session to the saved run text within the context limit', async (t) => {
  const place = makePlace(t);
  const answer = await type(place, '$autonomia:afk --hours 1 finish the parser');
  const runText = join(readRun(place).runDirectory, 'run.md');
  const context = getContext(answer);

  assert.ok(context.includes(`\`${ runText }\``));
  assert.ok(context.length < CONTEXT_LIMIT);
  assert.match(context, /Skip .*judge R0/u);
  assert.match(context, /record revise/u);
  assert.match(context, /record limit/u);
  assert.match(context, /record direction/u);
  assert.match(context, /R<n>.*D<n>.*F<n>/u);
  assert.match(readFileSync(runText, 'utf8'), /^# \/afk run\n/u);
  assert.equal(context.includes('# /afk run'), false);
  assert.match(getMessage(answer), /^\$autonomia:afk started the run /u);
});

test('names a billed account kind in the preface of a start with paid steps', async (t) => {
  const place = makePlace(t);
  const answer = await type(place, '$autonomia:afk --api-steps 2 go', { account: 'apiKey' });

  assert.ok(getContext(answer).includes('Billing: the Codex account is `apiKey`, not a ChatGPT '
    + 'sign-in'));
});

test('gives the person the notice of the approval policy never at a start', async (t) => {
  const place = makePlace(t);
  const answer = await type(place, '$autonomia:afk go', {
    input: { permission_mode: 'bypassPermissions' },
  });

  assert.ok(getMessage(answer).endsWith('Under the approval policy never, a write the sandbox '
    + 'rejects is not asked for: the run records it with decide and stops the steps that rest '
    + 'on it.'));
});

test('refuses a start of a session that keeps no transcript and writes nothing', async (t) => {
  const place = makePlace(t);

  assert.ok(isRecord(EPHEMERAL));

  const answer = await type(place, '$autonomia:afk go', { input: EPHEMERAL });

  assert.equal(getMessage(answer), '$autonomia:afk does not start: this session keeps no '
    + 'transcript to read its sandbox from, as codex exec --ephemeral does, so the run\'s writes '
    + 'cannot be bounded; run it without --ephemeral, then type $autonomia:afk again');
  assert.equal(existsSync(stateDir(place)), false);
});

test('refuses a start on a billed account and writes nothing', async (t) => {
  const place = makePlace(t);
  const answer = await type(place, '$autonomia:afk go', { account: 'apiKey' });

  assert.match(getMessage(answer), /^\$autonomia:afk does not start: the account is apiKey/u);
  assert.equal(existsSync(stateDir(place)), false);
});

test('refuses a start while a Claude Code run is active in the repository', async (t) => {
  const place = makePlace(t);

  writeClaudeRun(place, 1);

  const answer = await type(place, '$autonomia:afk go');

  assert.match(getMessage(answer), /the Claude Code \/afk run of session claude-session is active/u);
  assert.equal(existsSync(stateDir(place)), false);
  assert.equal(existsSync(join(place.repo, REPOSITORY_MARKER)), false);
});

test('has Claude Code refuse a start while the Codex run is active', async (t) => {
  const place = makePlace(t);
  const claudeDir = join(place.home, '.yapus/user-data/state/claude/default/inline');

  await type(place, '$autonomia:afk go');

  const target = { dataDir: claudeDir, sessionId: CLAUDE_SESSION };
  const request = { env: place.env, time: new Date().toISOString() };

  assert.equal(activeRun(place.repo, place.env), true);
  assert.equal(getRunConflict(target, place.repo, request), CODEX_CONFLICT);
});

test('lets Claude Code start once the Codex run is off', async (t) => {
  const place = makePlace(t);
  const claudeDir = join(place.home, '.yapus/user-data/state/claude/default/inline');

  await type(place, '$autonomia:afk go');
  await type(place, '$autonomia:afk off');

  const target = { dataDir: claudeDir, sessionId: CLAUDE_SESSION };
  const request = { env: place.env, time: new Date().toISOString() };

  assert.equal(activeRun(place.repo, place.env), false);
  assert.equal(getRunConflict(target, place.repo, request), undefined);
});

test('ends the run on off and removes both markers', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk go');

  const answer = await withContextusOnly(place, '$autonomia:afk off');

  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'ended');
  assert.equal(existsSync(join(stateDir(place), STATE_MARKER)), false);
  assert.equal(existsSync(join(place.repo, REPOSITORY_MARKER)), false);
  assert.equal(getMessage(answer), getContext(answer));
});

test('undoes the session\'s active run after taking its own marker away', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk go');
  writeFileSync(join(place.repo, 'tracked.txt'), 'run\n');

  const answer = await withContextusOnly(place, '$autonomia:afk undo');

  assert.match(getMessage(answer), /afk undo of `[^`]+`: back at the handover\./u);
  assert.equal(readTracked(place), 'start\n');
  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'ended');
  assert.equal(existsSync(join(place.repo, REPOSITORY_MARKER)), false);
});

test('restores the tree an undo replaced with a second undo', async (t) => {
  const place = makePlace(t);

  await runAndEnd(place);
  await type(place, '$autonomia:afk undo');

  const answer = await type(place, '$autonomia:afk undo');

  assert.match(getMessage(answer), /back at the state the last undo replaced\./u);
  assert.equal(readTracked(place), 'run\n');
});

test('refuses an undo while a Claude Code run is active and resets nothing', async (t) => {
  const place = makePlace(t);

  await runAndEnd(place);
  writeClaudeRun(place, 1);

  const answer = await type(place, '$autonomia:afk undo');

  assert.match(getMessage(answer),
    /^\$autonomia:afk undo does not run: the Claude Code \/afk run of session claude-session /u);
  assert.equal(readTracked(place), 'run\n');
});

test('undoes while a Claude Code run past its deadline stands', async (t) => {
  const place = makePlace(t);

  await runAndEnd(place);
  writeClaudeRun(place, 13);

  const answer = await type(place, '$autonomia:afk undo');

  assert.match(getMessage(answer), /back at the handover\./u);
  assert.equal(readTracked(place), 'start\n');
});

test('clears a marker a closed session left before a start', async (t) => {
  const place = makePlace(t);
  const deadline = new Date(Date.now() + HOUR_MS).toISOString();

  writeMarker(place, {
    id: '2026-12-20T08-00-00Z', root: place.repo, session: 'closed-session', deadline,
  });

  const answer = await type(place, '$autonomia:afk go');

  const marker = readMarker(place);

  assert.match(getMessage(answer), /^\$autonomia:afk started the run /u);
  assert.ok(isRecord(marker));
  assert.equal(marker.session, SESSION);
});

test('clears a marker past its deadline before a start', async (t) => {
  const place = makePlace(t);

  markDeadRun(place);

  const answer = await type(place, '$autonomia:afk go');
  const marker = readMarker(place);

  assert.match(getMessage(answer), /^\$autonomia:afk started the run /u);
  assert.ok(isRecord(marker));
  assert.equal(marker.session, SESSION);
});

test('clears a marker past its deadline before an undo', async (t) => {
  const place = makePlace(t);

  await runAndEnd(place);
  markDeadRun(place);

  const answer = await type(place, '$autonomia:afk undo');

  assert.match(getMessage(answer), /back at the handover\./u);
  assert.equal(existsSync(join(place.repo, REPOSITORY_MARKER)), false);
});

test('points the status word to the skill\'s status program and starts nothing', async (t) => {
  const place = makePlace(t);
  const answer = await withContextusOnly(place, '$autonomia:afk status');

  assert.deepEqual(answer, { hookSpecificOutput: {
    hookEventName: 'UserPromptSubmit',
    additionalContext: '$autonomia:afk status starts nothing: append status to the afk skill\'s '
      + 'command and show its output.',
  } });
  assert.equal(existsSync(stateDir(place)), false);
});

test('ends the wait of an ask with another typed prompt during a run', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk go');

  const { runDirectory } = readRun(place);

  appendRunRow(runDirectory, {
    kind: 'ask', items: ['F1'], question: 'Which name?', reason: 'the plan leaves it open',
  }, new Date().toISOString());

  const answer = await withContextusOnly(place, 'call it parse');

  assert.equal(answer, undefined);
  assert.equal(readRunRows(runDirectory).at(-1)?.kind, 'reply');
});

// The prompt the desktop skill picker sends for the installed afk skill, the
// hook's plugin root being the repository, with the text after the link.
function picked(place: Place, text: string): string {
  return `[$autonomia:afk](${ join(place.repo, 'skills/afk/SKILL.md') }) ${ text }`;
}

test('starts a run from the skill picker\'s link to the afk skill', async (t) => {
  const place = makePlace(t);
  const answer = await type(place, picked(place, '--hours 1 finish the parser'));

  assert.match(getMessage(answer), /^\$autonomia:afk started the run /u);
  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'active');
});

test('ends a run on off sent as the skill picker\'s link', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk go');
  await type(place, picked(place, 'off'));

  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'ended');
});

test('undoes a run on undo sent as the skill picker\'s link', async (t) => {
  const place = makePlace(t);

  await runAndEnd(place);

  const answer = await type(place, picked(place, 'undo'));

  assert.match(getMessage(answer), /back at the handover\./u);
  assert.equal(readTracked(place), 'start\n');
});

test('points status sent as the skill picker\'s link to the status program', async (t) => {
  const place = makePlace(t);
  const answer = await type(place, picked(place, 'status'));

  assert.ok(getContext(answer).startsWith('$autonomia:afk status starts nothing'));
  assert.equal(existsSync(stateDir(place)), false);
});

test('reads a link to another skill file as no afk prompt', async (t) => {
  const place = makePlace(t);
  const answer = await type(place,
    `[$autonomia:afk](${ join(place.home, 'skills/afk/SKILL.md') }) --hours 1 go`);

  assert.equal(answer, undefined);
  assert.equal(existsSync(stateDir(place)), false);
});

test('answers no afk prompt Codex sends by itself', async (t) => {
  const place = makePlace(t);
  const answer = await type(place, '$autonomia:afk go', { input: { turn_id: undefined } });

  assert.equal(answer, undefined);
  assert.equal(existsSync(stateDir(place)), false);
});

test('refuses a handover with an option /afk does not know', async (t) => {
  const place = makePlace(t);
  const answer = await type(place, '$autonomia:afk --minutes 5 go');

  assert.match(getMessage(answer), /^\$autonomia:afk does not start: --minutes is not an option/u);
  assert.equal(existsSync(stateDir(place)), false);
});

// The shell command from the run text, with the words the main agent supplies.
function record(place: Place, words: string) {
  const text = readFileSync(join(readRun(place).runDirectory, 'run.md'), 'utf8');
  const command = /^- Record: `(.+)`$/mu.exec(text)?.[1];

  assert.ok(command !== undefined);

  return spawnSync('bash', ['-c', `${ command } ${ words }`], {
    env: place.env, encoding: 'utf8', timeout: 10000,
  });
}

test('ends a subscription run without calling Claude for usage or recording a reading',
  async (t) => {
    const place = makePlace(t);

    await type(place, '$autonomia:afk finish the parser');

    const hook = makeHook(place, '', {});
    const run = readRun(place);

    writeFileSync(join(run.runDirectory, 'finish.json'), JSON.stringify({
      goals: [{ id: 'G1', text: 'finish the parser' }],
      items: [{ id: 'F1', text: 'done', check: { kind: 'command', command: 'true' } }],
      fences: [],
    }));
    const revised = record(place, 'revise --reason handover');

    assert.equal(revised.status, 0, revised.stderr);

    const answer = answerStop({
      ...hook, event: 'Stop', input: { ...hook.input, hook_event_name: 'Stop' },
    });

    assert.match(String(answer?.reason), /finished, 1 pass of 1 finish items/u);
    assert.equal(existsSync(join(place.home, 'usage')), false);
    assert.deepEqual(readRunRows(run.runDirectory).map(({ kind }) => kind), ['revision']);
  });

test('keeps revision zero goals through a revision that asks for a judge', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk --no-nested finish the parser');

  const run = readRun(place);
  const path = join(run.runDirectory, 'finish.json');
  const list = {
    goals: [{ id: 'G1', text: 'finish the parser' }],
    items: [{ id: 'F1', text: 'parse', check: { kind: 'command', command: 'true' } }],
    fences: [],
  };

  writeFileSync(path, JSON.stringify(list));
  assert.equal(record(place, 'revise --reason handover').status, 0);
  writeFileSync(path, JSON.stringify({ ...list, goals: [{ id: 'G1', text: 'change' }] }));
  assert.match(record(place, 'revise --reason change').stderr, /changes the goals of revision 0/u);
  writeFileSync(path, JSON.stringify({ ...list, branch: 'main' }));
  assert.equal(record(place, 'revise --reason branch').status, 0);
  await type(place, '$autonomia:afk off');

  const report = readFileSync(join(run.runDirectory, 'return.md'), 'utf8');

  assert.match(report, /revision R1 has no verdict/u);
  assert.match(report, /- Goal G1: finish the parser/u);
});

test('records direction answers and requires the outcome of the previous change', async (t) => {
  const place = makePlace(t);
  const words = 'direction --stand started --drift none --next test';

  await type(place, '$autonomia:afk finish the parser');
  assert.equal(record(place, words).status, 0);
  assert.equal(record(place, words).status, 2);
  assert.equal(record(place, `${ words } --previous tested`).status, 0);
  await type(place, '$autonomia:afk off');

  const report = readFileSync(join(readRun(place).runDirectory, 'return.md'), 'utf8');

  assert.match(report, /- Direction: 2 rows; the last, at .*: started; drift: none; next: test\./u);
});

test('counts the run jobs on off and restores the remaining launch budget', async (t) => {
  const place = makePlace(t);
  const directory = join(makeHook(place, '', {}).runtime, 'orchestra');
  const job = { role: 'reader', generation: 1, tree: 'a', limit: 2, capacity: 2 };

  reserve(directory, { ...job, call: 'before' });
  await type(place, '$autonomia:afk finish the parser');
  reserve(directory, { ...job, call: 'during' });
  await type(place, '$autonomia:afk off');

  const report = readFileSync(join(readRun(place).runDirectory, 'return.md'), 'utf8');

  assert.match(report, /Launches by agent type since the handover: 1 orchestra:reader\./u);
  assert.partialDeepStrictEqual(readLimit(stateDir(place), SESSION), { kind: 'value', value: 61 });
});

test('ignores plain /afk undo without restoring files', async (t) => {
  const place = makePlace(t);

  await runAndEnd(place);
  assert.equal(await type(place, '/afk undo'), undefined);
  assert.equal(readTracked(place), 'run\n');
});

test('ignores plain /autonomia:afk status without starting a run', async (t) => {
  const place = makePlace(t);

  assert.equal(await type(place, '/autonomia:afk status'), undefined);
  assert.equal(existsSync(stateDir(place)), false);
});

test('leaves the successor marker when an expired session types off', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  const state = stateDir(place);
  const original = readRunState(state, SESSION);

  assert.equal(original.kind, 'run');
  writeRunState(state, SESSION, {
    ...original.state, deadline: new Date(Date.now() - HOUR_MS).toISOString(),
  });
  const other = getRunState(place.repo, 'other', new Date().toISOString());
  const successor = {
    id: other.runId, session: 'other', root: place.repo, deadline: other.deadline,
  };

  writeRunState(state, 'other', { ...other, pluginDataDir: state });
  writeMarker(place, successor);
  await type(place, '$autonomia:afk off');
  assert.deepEqual(readMarker(place), successor);
});

test('gives the Orchestra refusal route in the preface and saved run text', async (t) => {
  const place = makePlace(t);
  const answer = await type(place, '$autonomia:afk work');
  const saved = readFileSync(join(readRun(place).runDirectory, 'run.md'), 'utf8');
  const route = /mcp__yapus_orchestra__start.*mcp__yapus_orchestra__result.*this session/u;

  assert.match(saved, route);
  assert.match(getContext(answer), route);
});

const DECIDE = 'decide --subject name --choice parse --reason plan --way-back mv';

async function finishWithDecision(place: Place): Promise<string> {
  await type(place, '$autonomia:afk work');
  assert.equal(record(place, DECIDE).status, 0);
  const answer = await type(place, '$autonomia:afk off');

  assert.match(getMessage(answer), /Decision 1 in your decision record: \d{4}-\d{2}:\d+/u);

  return readRun(place).runDirectory;
}

test('shows decision ids on undo only for the session\'s own run', async (t) => {
  const first = makePlace(t);
  const second = { ...first, session: 'second-session' };
  const older = await finishWithDecision(first);

  // Restore point refs have one-second resolution across sessions.
  await delay(1000);
  const newer = await finishWithDecision(second);
  const newest = getMessage(await type(first, '$autonomia:afk undo'));

  assert.ok(newest.includes(getRunName(newer)));
  assert.doesNotMatch(newest, /\d{4}-\d{2}:\d+/u);
  assert.ok(newest.includes(join(newer, 'return.md')));

  const named = `$autonomia:afk undo ${ getRunName(older) }`;
  const other = getMessage(await type(second, named));

  assert.ok(other.includes(getRunName(older)));
  assert.doesNotMatch(other, /\d{4}-\d{2}:\d+/u);
  assert.ok(other.includes(join(older, 'return.md')));
  const own = getMessage(await type(first, named));

  assert.match(own, /Decision 1 in your decision record: \d{4}-\d{2}:1\./u);
});

test('labels the shell decision pending while it has no permanent id', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  const decided = record(place, DECIDE);

  assert.match(decided.stdout, /decision row 1.*pending/u);
  assert.doesNotMatch(decided.stdout, /\d{4}-\d{2}:\d/u);
  assert.match(record(place, 'search parse').stdout, /^Local search \(pending ids\)/u);
});

test('uses the permanent id in the report and off answer after a Stop replay', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  const run = readRun(place);

  assert.equal(record(place, DECIDE).status, 0);
  const [local] = readDecisionRows(join(run.runDirectory, 'decisions')).rows;

  assert.ok(local !== undefined);
  appendDecisionRow(decisionsDirectory(place.home), {
    kind: 'model', project: run.projectRoot, session: 'other', run: run.runId, runRow: 1,
    subject: 'file', choice: 'read', reason: 'plan', source: 'plan',
  }, local.time);
  answerStop({ ...makeHook(place, '', { hook_event_name: 'Stop' }), event: 'Stop' });
  const answer = await type(place, '$autonomia:afk off');
  const report = readFileSync(join(run.runDirectory, 'return.md'), 'utf8');

  assert.match(report, /Your decision record: \d{4}-\d{2}:2\./u);
  assert.doesNotMatch(report, /Your decision record: \d{4}-\d{2}:1\./u);
  assert.match(getMessage(answer), /Decision 1.*\d{4}-\d{2}:2/u);
});

test('labels local precedent ids pending in the report', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  const run = readRun(place);

  assert.equal(record(place, DECIDE).status, 0);
  const [local] = readDecisionRows(join(run.runDirectory, 'decisions')).rows;

  assert.ok(local !== undefined);
  appendRunRow(run.runDirectory, {
    kind: 'decision', subject: 'name', choice: 'parse', reason: 'match', wayBack: 'mv',
    source: 'precedent', precedents: [local.id], publicInterface: false,
  }, local.time);
  await type(place, '$autonomia:afk off');
  assert.match(readFileSync(join(run.runDirectory, 'return.md'), 'utf8'),
    /precedent, pending local id/u);
});

test('recovers a decision and its question on Stop when the local append failed', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  const { runDirectory } = readRun(place);

  appendRunRow(runDirectory, { kind: 'question', text: 'Which name?', options: [] },
    new Date().toISOString());
  writeFileSync(join(runDirectory, 'decisions'), 'unavailable');
  assert.equal(record(place, `${ DECIDE } --question 1`).status, 2);
  answerStop({ ...makeHook(place, '', { hook_event_name: 'Stop' }), event: 'Stop' });
  assert.partialDeepStrictEqual(readDecisionRows(decisionsDirectory(place.home)).rows,
    [{ kind: 'model', runRow: 2, choice: 'parse', question: 'Which name?' }]);
});

test('recovers a run decision on off without a local copy', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  assert.equal(record(place, DECIDE).status, 0);
  rmSync(join(readRun(place).runDirectory, 'decisions'), { recursive: true });
  await type(place, '$autonomia:afk off');
  assert.partialDeepStrictEqual(readDecisionRows(decisionsDirectory(place.home)).rows,
    [{ kind: 'model', runRow: 1, choice: 'parse' }]);
});

test('retries a pending decision before replacing the run after its writer died', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  assert.equal(record(place, DECIDE).status, 0);
  const store = decisionsDirectory(place.home);

  writeFileSync(store, 'unavailable');
  await type(place, '$autonomia:afk off');
  const refused = await type(place, '$autonomia:afk next');

  assert.match(getMessage(refused), /does not start.*decisions remain in the run/u);
  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'ended');
  rmSync(store);
  const lock = join(stateDir(place), 'sessions', SESSION, 'autonomia', 'run.lock');

  mkdirSync(lock);
  writeFileSync(join(lock, '2147483647_owner'), '');
  await type(place, '$autonomia:afk next');
  assert.equal(readDecisionRows(store).rows.length, 1);
  assert.equal(existsSync(lock), false);
});

test('copies a decision on off after the old writer abandoned its lock', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');
  assert.equal(record(place, DECIDE).status, 0);
  mkdirSync(join(readRun(place).runDirectory, 'decisions/write.lock'));
  await type(place, '$autonomia:afk off');
  assert.equal(readDecisionRows(decisionsDirectory(place.home)).rows.length, 1);
});

async function checkDecision(place: Place): Promise<void> {
  const directory = decisionsDirectory(place.home);

  await type(place, '$autonomia:afk work');
  const decided = record(place, DECIDE);

  assert.equal(decided.status, 0, decided.stderr);
  assert.equal(readRunRows(readRun(place).runDirectory).at(-1)?.kind, 'decision');
  assert.deepEqual(readDecisionRows(directory).rows, []);
  const hook = makeHook(place, '', { hook_event_name: 'Stop' });

  answerStop({ ...hook, event: 'Stop' });
  assert.partialDeepStrictEqual(readDecisionRows(directory).rows, [
    { kind: 'model', session: SESSION, runRow: 1, choice: 'parse' },
  ]);
  await type(place, '$autonomia:afk off');
  assert.equal(readDecisionRows(directory).rows.length, 1);
}

test('appends the local decision once from a hook without a grant', async (t) => {
  await checkDecision(makePlace(t));
});

test('keeps the shell decision local even with the decision store granted', async (t) => {
  const place = makePlace(t);

  grantRoots(place.env);
  await checkDecision(place);
});

test('ends on off and reports local decisions when the permanent store fails', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk work');

  assert.equal(record(place, DECIDE).status, 0);
  writeFileSync(decisionsDirectory(place.home), 'unavailable');
  const answer = await type(place, '$autonomia:afk off');

  assert.match(getMessage(answer), /decisions remain in the run/u);
  const report = readFileSync(join(readRun(place).runDirectory, 'return.md'), 'utf8');

  assert.match(report, /Your decision record: pending/u);
  assert.doesNotMatch(report, /Your decision record: \d/u);
  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'ended');
});

test('saves the command output with the Codex note after the heading', async (t) => {
  const place = makePlace(t);
  const capture = join(place.home, 'capture.cjs');
  const printed = join(place.home, 'printed.md');

  writeFileSync(capture, [
    'const fs = require("node:fs");',
    'const write = fs.writeSync;',
    'fs.writeSync = (fd, text, ...args) => {',
    '  if (fd === 1) fs.writeFileSync(process.env.PRINTED, text);',
    '  return write(fd, text, ...args);',
    '};',
    'require("node:module").syncBuiltinESMExports();',
  ].join('\n'));
  const env = { ...place.env, NODE_OPTIONS: `--require ${ JSON.stringify(capture) }`,
    PRINTED: printed };

  const answer = await type({ ...place, env }, '$autonomia:afk finish the parser');
  const note = getContext(answer).split('\n\n').slice(1).join('\n\n');
  const saved = readFileSync(join(readRun(place).runDirectory, 'run.md'), 'utf8');

  assert.match(note, /mcp__yapus_orchestra__start/u);
  assert.equal(saved, readFileSync(printed, 'utf8'));
  assert.ok(saved.startsWith(`# /afk run\n\n${ note }`));
});
