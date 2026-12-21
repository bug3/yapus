import { join } from 'node:path';
import { RUN_FILES } from '../../../../shared/afk/get-run-directory.ts';
import { type Handover, parseHandover, type Word } from '../../../../shared/afk/parse-handover.ts';
import { type Fields, field } from '../../../../shared/files/read-record.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { typed } from '../../../session/prompt-proof.ts';
import type { Hook } from '../../../session/read-hook.ts';
import { context } from '../../../session/run-hook.ts';
import { afkPlaces, holdMarker, programEnv } from '../afk-places.ts';
import { checkHooks } from '../host/check-hooks.ts';
import { checkHost } from '../host/check-host.ts';
import { findClaudeRun } from '../host/find-claude-run.ts';
import { type Account, readAccount } from '../host/read-account.ts';
import { clearStaleMarker, markRepository, unmarkRepository } from '../mark-repository.ts';
import { readNote } from '../read-note.ts';
import {
  prepareLockedRun, readSessionRun, type SessionRun, type SessionRunState,
} from '../read-session-run.ts';
import { type Program, type ProgramRun, runProgram } from '../run-program.ts';
import { syncDecisions } from '../records/sync-decisions.ts';
import { syncLaunches } from '../records/sync-launches.ts';
import { toCodexWords } from '../to-codex-words.ts';
import { withRunLock } from '../with-run-lock.ts';

// What a Claude Code afk program answered: its text, or why it did not act.
type Ran =
  | { readonly kind: 'done'; readonly text: string }
  | { readonly kind: 'refused'; readonly reason: string };

type Start = Extract<Handover, { readonly kind: 'start' }>;

interface StartRequest {
  readonly handover: Start;
  readonly review: typeof checkHooks;
  readonly account: () => Promise<Account>;
}

// The file the command program saves the run text in, in the run directory,
// as hooks/claude/autonomia/afk/state/get-run-text-path.ts names it, which
// hooks/codex may not import.
const RUN_TEXT_FILE = 'run.md';
const CODEX_COMMAND = /^\$(?:autonomia:)?afk(?=\s|$)/u;
const CLAUDE_COMMAND = '/afk';
// The command as a person types it on Codex.
const TYPED = '$autonomia:afk';
// The skill the desktop picker links to, below the plugin root.
const SKILL_PATH = 'skills/afk/SKILL.md';
// A Codex-only word, after the command written as Claude Code's.
const STATUS = /^\/afk\s+status(?=\s|$)/u;
// The permission_mode Codex gives a hook under the approval policy never.
const NEVER_ASKS = 'bypassPermissions';
const SUBSCRIPTION = 'chatgpt';
// Every sum of these limits stays under the 600 s the hook is registered
// with: a start first reads the account and the hooks, up to 30 s each, and
// an off or undo gets most of the rest, since a kill leaves its restore half
// done under Claude Code's undo lock.
const PROMPT_LIMIT_MS = 20_000;
const START_LIMIT_MS = 60_000;
const WORD_LIMIT_MS = 480_000;
const MS_PER_SECOND = 1000;
const STATUS_POINTER = '$autonomia:afk status starts nothing: append status to the afk '
  + 'skill\'s command and show its output.';
const NO_TRANSCRIPT = '$autonomia:afk does not start: this session keeps no transcript to read '
  + 'its sandbox from, as codex exec --ephemeral does, so the run\'s writes cannot be bounded; '
  + 'run it without --ephemeral, then type $autonomia:afk again';
const NEVER_NOTICE = 'Under the approval policy never, a write the sandbox rejects is not asked '
  + 'for: the run records it with decide and stops the steps that rest on it.';

// The answer to a typed prompt, as Claude Code's /afk gives it, through its
// prompt and command programs run on Codex's state: $autonomia:afk (or $afk,
// or the skill picker's link) <handover> starts a run once the host checks
// pass and points the session to the saved run text; off and undo end and
// undo a run; status points to the skill's status program. Slash commands
// are ignored. A typed reply ends a wait. A prompt Codex sends by
// itself gets no answer. The texts of Claude Code's programs read /afk as
// $autonomia:afk.
export async function answerPrompt(
  hook: Hook,
  account = (): Promise<Account> => readAccount(field(hook.input, 'cwd'), hook.env),
  review = checkHooks,
): Promise<Fields | undefined> {
  const { event, input } = hook;

  if (event !== 'UserPromptSubmit' || !typed(input)) {
    return undefined;
  }

  const prompt = toClaudeCommand(hook, input.prompt.trim());

  if (prompt === undefined) {
    if (!/^\/(?:autonomia:)?afk(?=\s|$)/u.test(input.prompt.trim())) {
      endWait(hook);
    }

    return undefined;
  }

  if (STATUS.test(prompt)) {
    return context(event, STATUS_POINTER);
  }

  const handover = parseHandover(prompt);

  if (handover === undefined) {
    return undefined;
  }

  switch (handover.kind) {
    case 'failure':
      return message(hook, toCodexWords(`$autonomia:afk does not start: ${ handover.detail }`));
    case 'word':
      return withRunLock(afkPlaces(hook.env).stateDir, hook.session,
        () => answerWord(hook, prompt, handover.word));
    case 'start':
      return answerStart(hook, prompt, { handover, account, review });
  }
}

// The prompt with its command written as Claude Code's: typed as
// $autonomia:afk or $afk, or sent by the desktop skill picker as a link to the
// installed skill, as hooks/codex/orchestra/commands/setting-request.ts reads
// it for orchestra, with the text after the link kept.
function toClaudeCommand(hook: Hook, prompt: string): string | undefined {
  const link = `[$autonomia:afk](${ join(hook.root, SKILL_PATH) })`;

  if (prompt.startsWith(link) && /^(?:\s|$)/u.test(prompt.slice(link.length))) {
    return `${ CLAUDE_COMMAND }${ prompt.slice(link.length) }`;
  }

  return CODEX_COMMAND.test(prompt) ? prompt.replace(CODEX_COMMAND, CLAUDE_COMMAND) : undefined;
}

// A start the host cannot bound is refused before anything is written; a
// stale repository marker is cleared before the start, and the run's own is
// written after it.
async function answerStart(hook: Hook, prompt: string, start: StartRequest): Promise<Fields> {
  const { input } = hook;

  if (input.transcript_path === undefined || input.transcript_path === null) {
    return message(hook, NO_TRANSCRIPT);
  }

  const host = await checkHost(hook, start.handover, start.account);

  if (host.kind === 'refuse') {
    return message(hook, host.reason);
  }

  const refusal = await start.review(hook);

  if (refusal !== undefined) {
    return message(hook, refusal);
  }

  return withRunLock(afkPlaces(hook.env).stateDir, hook.session,
    () => startRun(hook, prompt, { handover: start.handover, billing: host.billing }));
}

function startRun(
  hook: Hook,
  prompt: string,
  { handover, billing }: { readonly handover: Start; readonly billing: Account },
): Fields {
  const { env, initial } = hook;
  const prior = readOwnRun(hook);

  if (prior.kind === 'ended' || prior.kind === 'active') {
    const { warning } = syncDecisions(hook, prior.run);

    if (warning !== undefined) {
      return message(hook, `$autonomia:afk does not start. ${ warning }`);
    }
  }

  clearStaleMarker(initial, env, new Date().toISOString());

  // Both record limit and Stop consult the nested-session switch before
  // running claude -p /usage, even on a machine with a Claude subscription.
  const command = handover.nestedSessions
    ? prompt.replace(/^\/(?:autonomia:)?afk\b/u, '$& --no-nested')
    : prompt;
  const ran = runWords(hook, command);

  if (ran.kind === 'refused') {
    return message(hook, toCodexWords(ran.reason));
  }

  const run = readActiveRun(hook);

  return started(hook, run, { billing, unmarked: markRun(hook, run) });
}

// The first line of the error that kept the run's repository marker from
// being written, or undefined once it stands: the run is active by now, so
// the start is announced either way.
function markRun(hook: Hook, run: SessionRun): string | undefined {
  try {
    markRepository(run.workRoot, hook.env, {
      id: run.runId, root: run.workRoot, session: hook.session, deadline: run.deadline,
    });

    return undefined;
  } catch (error) {
    return getFirstLine(error);
  }
}

// Off and undo, which act on the project the session was opened in, with the
// repository marker settled after; an undo is refused while a Claude Code run
// is active in the repository, before anything is reset, clears a stale
// marker, and takes the session's own marker away first, so Claude Code's
// undo does not refuse for the session's own run.
function answerWord(hook: Hook, prompt: string, word: Word): Fields {
  const { env, initial } = hook;
  const before = readOwnRun(hook);
  const owner = before.kind === 'active' ? {
    id: before.run.runId, root: before.run.workRoot, session: hook.session,
    deadline: before.run.deadline,
  } : undefined;
  let hasRemoved = false;

  if (word === 'undo') {
    const time = new Date().toISOString();
    const claude = findClaudeRun(initial, env, time);

    if (claude !== undefined) {
      return message(hook, '$autonomia:afk undo does not run: the Claude Code /afk run of '
        + `session ${ claude.session } is active in this repository until ${ claude.deadline }; `
        + 'type /afk off in that session first');
    }

    clearStaleMarker(initial, env, time);

    if (owner !== undefined) {
      hasRemoved = unmarkRepository(owner.root, env, owner);
    }
  }

  try {
    const own = before.kind === 'active' || before.kind === 'ended' ? before.run : undefined;
    const synced = own === undefined ? undefined
      : { directory: own.runDirectory, ...syncDecisions(hook, own) };

    return message(hook, wordAnswer(word, runWords(hook, prompt, word), synced));
  } finally {
    if (owner !== undefined) {
      const after = readOwnRun(hook);

      if (after.kind === 'ended') {
        unmarkRepository(owner.root, env, owner);
      } else if (hasRemoved && after.kind === 'active' && after.run.runId === owner.id) {
        markRepository(owner.root, env, owner);
      }
    }
  }
}

// The command selects a project run, while the hook syncs the session's run.
// Only a successful undo identifies the selected directory.
function wordAnswer(
  word: Word,
  ran: Ran,
  synced: (ReturnType<typeof syncDecisions> & { readonly directory: string }) | undefined,
): string {
  const text = ran.kind === 'done' ? ran.text.trimEnd() : ran.reason;
  let answer = text;

  if (word === 'undo') {
    const selected = ran.kind === 'done' ? parseJson(text) : undefined;

    if (!isRecord(selected)) {
      return toCodexWords(text);
    }

    const directory = field(selected, 'runDirectory');

    answer = field(selected, 'text').trimEnd();

    if (directory !== synced?.directory) {
      const report = join(directory, RUN_FILES.report);

      return `${ toCodexWords(answer) }\nFor decision ids, see the report at ${ report }.`;
    }
  }

  return [toCodexWords(answer), ...(synced?.lines ?? []), synced?.warning]
    .filter((line) => line !== undefined).join('\n');
}

// Has the prompt program end the wait of the session's active run, which it
// does by a reply row while an ask waits; with no active run no program runs.
function endWait(hook: Hook): void {
  if (readOwnRun(hook).kind !== 'active') {
    return;
  }

  const release = holdMarker(afkPlaces(hook.env), new Date().toISOString());

  try {
    // Only the reply event matters. Never pass ordinary text to the slash parser.
    runPrompt(hook, 'reply', TYPED);
  } finally {
    release();
  }
}

// The prompt program takes the prompt as typed, then the command program
// acts on it, as Claude Code's /afk runs them, with the marker held so both
// find the state directory. Limit: when another hook placed the marker at the
// same moment with no run active and takes it back before the command
// program reads it, the start is refused and is typed again.
function runWords(hook: Hook, prompt: string, word?: Word): Ran {
  const places = afkPlaces(hook.env);
  const release = holdMarker(places, new Date().toISOString());

  try {
    const retry = word === undefined ? TYPED : `${ TYPED } ${ word }`;
    const taken = runPrompt(hook, prompt, retry);

    if (taken.kind === 'refused') {
      return taken;
    }

    syncLaunches(hook, places.stateDir);
    const words = [places.stateDir, hook.session];
    const env = programEnv(hook.env, hook.initial);
    const limitMs = word === undefined ? START_LIMIT_MS : WORD_LIMIT_MS;
    const run = runProgram('command', words, { stdin: '', env, limitMs });

    return toRan('command', run, { limitMs, retry });
  } finally {
    release();
  }
}

// The prompt program's answer: silence once it wrote the prompt file, or the
// reason of its block.
function runPrompt(hook: Hook, prompt: string, retry: string): Ran {
  const { input, session, env, initial } = hook;
  const stdin = JSON.stringify({
    session_id: session, prompt, permission_mode: input.permission_mode, cwd: input.cwd,
  });
  const run = runProgram('prompt', [], {
    stdin, env: programEnv(env, initial), limitMs: PROMPT_LIMIT_MS,
  });
  const ran = toRan('prompt', run, { limitMs: PROMPT_LIMIT_MS, retry });

  return ran.kind === 'done' && ran.text.trim() !== '' ? readBlock(ran.text) : ran;
}

function readBlock(stdout: string): Ran {
  const block = parseJson(stdout);
  const reason = isRecord(block) && typeof block.reason === 'string' ? block.reason : undefined;

  return { kind: 'refused', reason: reason ?? stdout.trim() };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// retry is the command a person types again after a timeout.
function toRan(
  program: Program,
  run: ProgramRun,
  { limitMs, retry }: { readonly limitMs: number; readonly retry: string },
): Ran {
  switch (run.kind) {
    case 'exited': {
      const stderr = run.stderr.trim();
      const exit = `the afk ${ program } program exited ${ String(run.status) }`;

      return run.status === 0 ? { kind: 'done', text: run.stdout }
        : { kind: 'refused', reason: stderr === '' ? exit : stderr };
    }

    case 'timeout':
      return { kind: 'refused', reason: `the afk ${ program } program ran past `
        + `${ String(limitMs / MS_PER_SECOND) } seconds; type ${ retry } again` };
    case 'missing':
      return { kind: 'refused', reason: `the afk ${ program } program cannot be found; `
        + 'check the installation' };
  }
}

function readOwnRun(hook: Hook): SessionRunState {
  return readSessionRun(afkPlaces(hook.env).stateDir, hook.session);
}

function readActiveRun(hook: Hook): SessionRun {
  const read = prepareLockedRun(afkPlaces(hook.env).stateDir, hook.session);

  if (read.kind !== 'active') {
    throw new Error('the afk command printed a run text, but the session holds no active run');
  }

  return read.run;
}

// The person learns the run, its deadline and its run text, with the notice
// that a rejected write is not asked for under the approval policy never and
// the one that the repository marker could not be written; the session gets
// the preface and the run text's path, never the run text, which can pass
// Codex's limit of added context.
function started(
  hook: Hook,
  run: SessionRun,
  { billing, unmarked }: { readonly billing: Account; readonly unmarked: string | undefined },
): Fields {
  const runText = join(run.runDirectory, RUN_TEXT_FILE);
  const note = readNote();

  const kind = billing === SUBSCRIPTION ? 'a ChatGPT sign-in'
    : `\`${ billing }\`, not a ChatGPT sign-in, so the run's steps can be billed`;
  const preface = 'An Autonomia run started in this Codex session. Before anything else, read '
    + `the whole run text at \`${ runText }\`. `
    + `Billing: the Codex account is ${ kind }.\n\n${ note }`;
  const notice = hook.input.permission_mode === NEVER_ASKS ? ` ${ NEVER_NOTICE }` : '';
  const warning = unmarked === undefined ? '' : ' The repository marker could not be written, so '
    + `Claude Code is not kept from starting in this repository: ${ unmarked }`;

  return {
    systemMessage: `$autonomia:afk started the run ${ run.runId } until ${ run.deadline }; `
      + `its run text is ${ runText }.${ notice }${ warning }`,
    ...context(hook.event, preface),
  };
}

function message(hook: Hook, text: string): Fields {
  return { systemMessage: text, ...context(hook.event, text) };
}
