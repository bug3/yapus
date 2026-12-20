import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { answerPrompt } from '../../../../hooks/codex/autonomia/afk/prompt/answer-prompt.ts';
import {
  readSessionRun,
  type SessionRun,
} from '../../../../hooks/codex/autonomia/afk/read-session-run.ts';
import type { Hook } from '../../../../hooks/codex/session/read-hook.ts';
import { activeRun } from '../../../../hooks/shared/afk/active-run.ts';
import type { Fields } from '../../../../hooks/shared/files/read-record.ts';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import { codexStateRoot } from '../../../../hooks/shared/store/layout/machine-store.ts';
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

// A repository whose tracked.txt holds start, a home, a claude on PATH that
// reports a subscription, and a transcript under workspace-write.
interface Place {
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
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\nprintf '%s\\n' '${ AUTH_STATUS }'\n`);
  chmodSync(join(bin, 'claude'), EXECUTABLE);
  writeFileSync(transcript, `${ TURN_CONTEXT }\n`);

  return {
    repo, home, transcript, env: { HOME: home, PATH: `${ bin }:${ process.env.PATH ?? '' }` },
  };
}

function makeHook(place: Place, prompt: string, input: Fields): Hook {
  return {
    env: place.env,
    input: {
      session_id: SESSION, hook_event_name: 'UserPromptSubmit', turn_id: 'turn-1',
      cwd: place.repo, prompt, transcript_path: place.transcript, permission_mode: 'default',
      ...input,
    },
    plugin: 'autonomia', version: '2.1.0', dependencies: [], root: place.repo, home: place.home,
    session: SESSION, event: 'UserPromptSubmit', initial: place.repo,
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

  return answerPrompt(makeHook(place, prompt, options.input ?? {}), () => Promise.resolve(kind));
}

function stateDir(place: Place): string {
  return codexStateRoot(place.env);
}

function readRun(place: Place): SessionRun {
  const read = readSessionRun(stateDir(place), SESSION);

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

  const answer = await type(place, '$autonomia:afk off');

  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'ended');
  assert.equal(existsSync(join(stateDir(place), STATE_MARKER)), false);
  assert.equal(existsSync(join(place.repo, REPOSITORY_MARKER)), false);
  assert.equal(getMessage(answer), getContext(answer));
});

test('undoes the session\'s active run after taking its own marker away', async (t) => {
  const place = makePlace(t);

  await type(place, '$autonomia:afk go');
  writeFileSync(join(place.repo, 'tracked.txt'), 'run\n');

  const answer = await type(place, '$autonomia:afk undo');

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
  const answer = await type(place, '$autonomia:afk status');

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

  const answer = await type(place, 'call it parse');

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
