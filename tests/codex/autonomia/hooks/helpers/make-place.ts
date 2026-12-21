import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import {
  chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, type TestContext } from 'node:test';
import type * as Prompt from '../../../../../hooks/codex/autonomia/afk/prompt/answer-prompt.ts';
import type * as Stop from '../../../../../hooks/codex/autonomia/afk/stop/answer-stop.ts';
import { buildMarket } from '../../../../../hooks/codex/package/build-market.ts';
import {
  readSessionRun,
  type SessionRun,
} from '../../../../../hooks/codex/autonomia/afk/read-session-run.ts';
import { handleEvent, type Handler } from '../../../../../hooks/codex/session/run-hook.ts';
import { type Hook, readHook } from '../../../../../hooks/codex/session/read-hook.ts';
import type { Fields } from '../../../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../../../hooks/shared/files/write-record.ts';
import { isRecord } from '../../../../../hooks/shared/is-record.ts';
import { codexStateRoot } from '../../../../../hooks/shared/store/layout/machine-store.ts';
import {
  writeRunState,
} from '../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { getRunState } from '../../../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeTempFiles } from '../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../helpers/run-git.ts';

export const SESSION = 'codex-session';

export const CLAUDE_SESSION = 'claude-session';

const DEAD_SESSION = 'dead-session';

export const HOUR_MS = 60 * 60 * 1000;

const EXECUTABLE = 0o755;

export const REPOSITORY_MARKER = '.git/yapus-codex-afk';

const AUTH_STATUS = '{"authMethod":"claude.ai","apiProvider":"firstParty"}';
const TURN_CONTEXT = JSON.stringify({
  timestamp: '2026-12-20T08:00:00.000Z', ordinal: 3, type: 'turn_context',
  payload: { approval_policy: 'on-request', sandbox_policy: { type: 'workspace-write' } },
});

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

export const { answerPrompt } = PROMPT;

export const { answerStop } = STOP;

// A repository whose tracked.txt holds start, a home, a claude on PATH that
// reports a subscription, and a transcript under workspace-write.
export interface Place {
  readonly session: string;
  readonly repo: string;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly transcript: string;
}

export function makePlace(t: TestContext): Place {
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

export function makeHook(place: Place, prompt: string, input: Fields): Hook {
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
export function type(
  place: Place,
  prompt: string,
  options: { readonly input?: Fields; readonly account?: string } = {},
): Promise<Fields | undefined> {
  const kind = options.account ?? 'chatgpt';

  return answerPrompt(makeHook(place, prompt, options.input ?? {}), () => Promise.resolve(kind),
    () => Promise.resolve(undefined));
}

export function withContextusOnly(
  place: Place,
  prompt: string,
): ReturnType<Handler> {
  const hook = readHook(makeHook(place, prompt, {}).input, {
    ...place.env, PLUGIN_ROOT: join(MARKET, 'plugins/autonomia'),
  });

  writeRecord(join(hook.runtime, 'contextus/active.json'), {
    format: 1, initial: hook.initial, epoch: 'epoch',
  });

  return handleEvent(hook, (input) => answerPrompt(input));
}

export function stateDir(place: Place): string {
  return codexStateRoot(place.env);
}

export function readRun(place: Place): SessionRun {
  const read = readSessionRun(stateDir(place), place.session);

  assert.ok(read.kind === 'active' || read.kind === 'ended');

  return read.run;
}

export function readMarker(place: Place): unknown {
  return JSON.parse(readFileSync(join(place.repo, REPOSITORY_MARKER), 'utf8'));
}

export function writeMarker(place: Place, owner: Fields): void {
  writeFileSync(join(place.repo, REPOSITORY_MARKER), `${ JSON.stringify(owner) }\n`);
}

export function readTracked(place: Place): string {
  return readFileSync(join(place.repo, 'tracked.txt'), 'utf8');
}

// A Claude Code run of CLAUDE_SESSION in the repository, started hours ago
// with a deadline 12 hours after its start; returns its state directory.
export function writeClaudeRun(place: Place, hoursAgo: number): string {
  const claudeDir = join(place.home, '.yapus/user-data/state/claude/default/inline');
  const startedAt = new Date(Date.now() - hoursAgo * HOUR_MS).toISOString();

  writeRunState(claudeDir, CLAUDE_SESSION, getRunState(place.repo, CLAUDE_SESSION, startedAt));

  return claudeDir;
}

// The repository marker of a Codex session that died during its run: the run
// started 13 hours ago and holds no end, so only its deadline, an hour past,
// makes the marker stale.
export function markDeadRun(place: Place): void {
  const startedAt = new Date(Date.now() - 13 * HOUR_MS).toISOString();
  const state = getRunState(place.repo, DEAD_SESSION, startedAt);

  writeRunState(stateDir(place), DEAD_SESSION, state);
  writeMarker(place, {
    id: state.runId, root: place.repo, session: DEAD_SESSION, deadline: state.deadline,
  });
}

export function getContext(answer: Fields | undefined): string {
  const output = answer?.hookSpecificOutput;

  assert.ok(typeof output === 'object' && output !== null && 'additionalContext' in output);
  assert.ok(typeof output.additionalContext === 'string');

  return output.additionalContext;
}

export function getMessage(answer: Fields | undefined): string {
  assert.ok(typeof answer?.systemMessage === 'string');

  return answer.systemMessage;
}

// A run started, its tracked file changed by its work, and ended by off.
export async function runAndEnd(place: Place): Promise<void> {
  await type(place, '$autonomia:afk --hours 1 change the file');
  writeFileSync(join(place.repo, 'tracked.txt'), 'run\n');
  await type(place, '$autonomia:afk off');
}

// The words that record one decision.
export const DECIDE = 'decide --subject name --choice parse --reason plan --way-back mv';

// The shell command from the run text, with the words the main agent supplies.
export function record(place: Place, words: string): SpawnSyncReturns<string> {
  const text = readFileSync(join(readRun(place).runDirectory, 'run.md'), 'utf8');
  const command = /^- Record: `(.+)`$/mu.exec(text)?.[1];

  assert.ok(command !== undefined);

  return spawnSync('bash', ['-c', `${ command } ${ words }`], {
    env: place.env, encoding: 'utf8', timeout: 10000,
  });
}

// The prompt the desktop skill picker sends for the installed afk skill, the
// hook's plugin root being the repository, with the text after the link.
export function picked(place: Place, text: string): string {
  return `[$autonomia:afk](${ join(place.repo, 'skills/afk/SKILL.md') }) ${ text }`;
}
