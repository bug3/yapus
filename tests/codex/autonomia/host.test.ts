import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { checkHost } from '../../../hooks/codex/autonomia/afk/host/check-host.ts';
import {
  findClaudeRun,
} from '../../../hooks/codex/autonomia/afk/host/find-claude-run.ts';
import { readAccount } from '../../../hooks/codex/autonomia/afk/host/read-account.ts';
import { readTranscript } from '../../../hooks/codex/autonomia/afk/host/read-transcript.ts';
import type { Hook } from '../../../hooks/codex/session/read-hook.ts';
import type { RunState } from '../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  writeRunState,
} from '../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { getRunState } from '../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../helpers/make-temp-repo.ts';
import { runGit } from '../../helpers/run-git.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { startProvider } from '../fixtures/start-provider.ts';

const HOUR_MS = 60 * 60 * 1000;
const SESSION = 'claude-session';
const START = {
  kind: 'start', hours: 1, nestedSessions: true, apiSteps: 0, text: 'goal',
} as const;
const PAID = { ...START, apiSteps: 2 };
const BILLED = ['apiKey', 'amazonBedrock', 'gcp', 'signed-out', 'custom-provider'];

interface Place {
  readonly home: string;
  readonly repo: string;
}

function makePlace(t: TestContext): Place {
  const repo = makeTempRepo(t);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'start'], repo);

  return { home: makeTempDir(t), repo };
}

// A turn_context line as Codex 0.179.0 writes it in its rollout file.
function turnContext(sandbox: string, approval: unknown = 'on-request'): string {
  return JSON.stringify({
    timestamp: '2026-12-20T08:00:00.000Z', ordinal: 3, type: 'turn_context',
    payload: { approval_policy: approval, sandbox_policy: { type: sandbox } },
  });
}

function writeTranscript(t: TestContext, lines: readonly string[]): string {
  const path = join(makeTempDir(t), 'rollout.jsonl');

  writeFileSync(path, `${ lines.join('\n') }\n`);

  return path;
}

// A Claude Code run state of SESSION in the profile and origin under the
// home, started hours ago with a deadline 12 hours after its start.
function writeClaudeRun(place: Place, keys: { profile: string; origin: string }, state: {
  readonly hoursAgo: number;
  readonly projectRoot?: string;
  readonly values?: Partial<RunState>;
}): string {
  const stateDir = join(place.home, '.yapus/user-data/state/claude', keys.profile, keys.origin);
  const startedAt = new Date(Date.now() - state.hoursAgo * HOUR_MS).toISOString();

  writeRunState(stateDir, SESSION, {
    ...getRunState(state.projectRoot ?? place.repo, SESSION, startedAt), ...state.values,
  });

  return stateDir;
}

function makeHook(place: Place, transcript: string | undefined, cwd = place.repo): Hook {
  return {
    env: { HOME: place.home, PATH: process.env.PATH }, input: {
      session_id: 'codex-session', hook_event_name: 'UserPromptSubmit', cwd,
      ...transcript === undefined ? {} : { transcript_path: transcript },
    },
    plugin: 'autonomia', version: '2.1.0', dependencies: [], root: place.repo, home: place.home,
    session: 'codex-session', event: 'UserPromptSubmit', initial: place.repo,
    runtime: join(place.home, 'runtime'),
  };
}

function account(kind: string): () => Promise<string> {
  return () => Promise.resolve(kind);
}

function unread(): Promise<string> {
  return Promise.reject(new Error('Codex app-server closed'));
}

function listTree(directory: string): string[] {
  return readdirSync(directory, { recursive: true, encoding: 'utf8' }).sort();
}

test('reads the policies of the transcript\'s last turn context', (t) => {
  const path = writeTranscript(t, [
    '{"type":"session_meta","payload":{}}', turnContext('read-only', 'never'),
    turnContext('workspace-write'),
  ]);

  assert.deepEqual(readTranscript(path), {
    sandbox: 'workspace-write', approvalPolicy: 'on-request',
  });
});

test('names a granular approval policy by its key', (t) => {
  const path = writeTranscript(t, [turnContext('workspace-write', { granular: { rules: true } })]);

  assert.deepEqual(readTranscript(path), {
    sandbox: 'workspace-write', approvalPolicy: 'granular',
  });
});

test('reads no turn context from a missing, relative or contextless transcript', (t) => {
  const directory = makeTempDir(t);

  assert.equal(readTranscript(join(directory, 'missing.jsonl')), undefined);
  assert.equal(readTranscript('rollout.jsonl'), undefined);
  assert.equal(readTranscript(undefined), undefined);
  assert.equal(readTranscript(writeTranscript(t, ['{"type":"session_meta"}'])), undefined);
  assert.equal(readTranscript(writeTranscript(t, [
    '{"type":"turn_context","payload":{"approval_policy":"never"}}',
  ])), undefined);
});

test('finds no Claude Code run when the home holds no state', (t) => {
  const place = makePlace(t);

  const time = new Date().toISOString();

  assert.equal(findClaudeRun(place.repo, { HOME: place.home }, time), undefined);
});

test('finds an active Claude Code run in any profile and origin', (t) => {
  const place = makePlace(t);
  const time = new Date().toISOString();

  writeClaudeRun(place, { profile: 'default', origin: 'yapus' }, { hoursAgo: 13 });

  const deadline = new Date(Date.now() + 11 * HOUR_MS);

  writeClaudeRun(place, { profile: 'c0ffee12', origin: 'inline' }, {
    hoursAgo: 1, values: { deadline: deadline.toISOString() },
  });

  assert.deepEqual(findClaudeRun(place.repo, { HOME: place.home }, time), {
    session: SESSION, deadline: deadline.toISOString(),
  });
});

test('finds a Claude Code run from a subfolder and from a linked worktree', (t) => {
  const place = makePlace(t);
  const worktree = join(makeTempDir(t), 'worktree');
  const time = new Date().toISOString();

  runGit(['worktree', 'add', '--quiet', '-b', 'side', worktree], place.repo);
  mkdirSync(join(place.repo, 'src'));
  writeClaudeRun(place, { profile: 'default', origin: 'yapus' }, { hoursAgo: 1 });

  for (const root of [join(place.repo, 'src'), worktree]) {
    assert.equal(findClaudeRun(root, { HOME: place.home }, time)?.session, SESSION);
  }
});

test('finds a Claude Code run whose work root alone lies in the repository', (t) => {
  const place = makePlace(t);
  const other = makeTempRepo(t);

  writeClaudeRun(place, { profile: 'default', origin: 'yapus' }, {
    hoursAgo: 1, projectRoot: other, values: { workRoot: place.repo },
  });

  assert.equal(findClaudeRun(place.repo, { HOME: place.home }, new Date().toISOString())?.session,
    SESSION);
});

test('finds no Claude Code run ended, past its deadline, invalid or elsewhere', (t) => {
  const place = makePlace(t);
  const other = makeTempRepo(t);
  const time = new Date().toISOString();

  writeClaudeRun(place, { profile: 'p1', origin: 'yapus' }, {
    hoursAgo: 1, values: { endedAt: time, endReason: 'off' },
  });
  writeClaudeRun(place, { profile: 'p2', origin: 'yapus' }, { hoursAgo: 13 });
  writeClaudeRun(place, { profile: 'p3', origin: 'yapus' }, { hoursAgo: 1, projectRoot: other });

  const invalid = join(place.home, '.yapus/user-data/state/claude/p4/yapus/sessions', SESSION,
    'autonomia');

  mkdirSync(invalid, { recursive: true });
  writeFileSync(join(invalid, 'afk.json'), '{"runId":1}');

  assert.equal(findClaudeRun(place.repo, { HOME: place.home }, time), undefined);
});

test('passes a start on a ChatGPT sign-in with its billing', async (t) => {
  const place = makePlace(t);
  const hook = makeHook(place, writeTranscript(t, [turnContext('workspace-write')]));

  assert.deepEqual(await checkHost(hook, START, account('chatgpt')), {
    kind: 'pass', billing: 'chatgpt', sandbox: 'workspace-write',
  });
});

test('refuses the read-only sandbox only under the approval policy never', async (t) => {
  const place = makePlace(t);
  const check = (sandbox: string, approval: string) => checkHost(
    makeHook(place, writeTranscript(t, [turnContext(sandbox, approval)])), START,
    account('chatgpt'),
  );

  assert.deepEqual(await check('read-only', 'never'), {
    kind: 'refuse',
    reason: '$autonomia:afk does not start: the sandbox is read-only under the approval policy '
      + 'never, so the run can write neither its finish list nor its work; start Codex with '
      + '--sandbox workspace-write, then type $autonomia:afk again',
  });
  assert.equal((await check('read-only', 'on-request')).kind, 'pass');
  assert.equal((await check('workspace-write', 'never')).kind, 'pass');
});

test('refuses each account but a ChatGPT sign-in while no paid step is allowed', async (t) => {
  const place = makePlace(t);
  const hook = makeHook(place, writeTranscript(t, [turnContext('workspace-write')]));

  for (const kind of BILLED) {
    assert.deepEqual(await checkHost(hook, START, account(kind)), {
      kind: 'refuse',
      reason: `$autonomia:afk does not start: the account is ${ kind }, not a ChatGPT sign-in, `
        + 'so the run\'s steps can be billed; sign in with ChatGPT, or allow paid steps with '
        + '--api-steps <n>',
    });
  }
});

test('passes each account with its billing once paid steps are allowed', async (t) => {
  const place = makePlace(t);
  const hook = makeHook(place, writeTranscript(t, [turnContext('workspace-write')]));

  for (const kind of BILLED) {
    assert.deepEqual(await checkHost(hook, PAID, account(kind)), {
      kind: 'pass', billing: kind, sandbox: 'workspace-write',
    });
  }
});

test('refuses an account it cannot read unless paid steps are allowed', async (t) => {
  const place = makePlace(t);
  const hook = makeHook(place, writeTranscript(t, [turnContext('workspace-write')]));

  assert.deepEqual(await checkHost(hook, START, unread), {
    kind: 'refuse',
    reason: '$autonomia:afk does not start: the account cannot be read (Codex app-server '
      + 'closed), so the run\'s steps can be billed; sign in with ChatGPT, or allow paid steps '
      + 'with --api-steps <n>',
  });
  assert.deepEqual(await checkHost(hook, PAID, unread), {
    kind: 'pass', billing: 'unknown', sandbox: 'workspace-write',
  });
});

test('passes danger-full-access with the sandbox for the start notice', async (t) => {
  const place = makePlace(t);
  const hook = makeHook(place, writeTranscript(t, [turnContext('danger-full-access', 'never')]));

  assert.deepEqual(await checkHost(hook, START, account('chatgpt')), {
    kind: 'pass', billing: 'chatgpt', sandbox: 'danger-full-access',
  });
});

test('refuses an unknown sandbox or missing turn context before reading the account',
  async (t) => {
    const place = makePlace(t);
    const never = () => assert.fail('the account was read');
    const unknown = writeTranscript(t, [
      turnContext('danger-full-access', 'never'), turnContext('unknown', 'never'),
    ]);

    for (const transcript of [unknown, undefined, join(place.home, 'missing.jsonl')]) {
      assert.deepEqual(await checkHost(makeHook(place, transcript), PAID, never), {
        kind: 'refuse',
        reason: '$autonomia:afk does not start: this session\'s sandbox cannot be read from its '
          + 'transcript, so the run\'s writes cannot be bounded; start a new session, then type '
          + '$autonomia:afk again',
      });
    }
  });

test('refuses while a Claude Code run of any profile is active and writes nothing', async (t) => {
  const place = makePlace(t);
  const transcript = writeTranscript(t, [turnContext('workspace-write')]);
  // The session moved into another repository, which holds no run.
  const hook = makeHook(place, transcript, makeTempRepo(t));

  writeClaudeRun(place, { profile: 'c0ffee12', origin: 'inline' }, { hoursAgo: 1 });

  const before = listTree(place.home);
  const check = await checkHost(hook, PAID, () => assert.fail('the account was read'));

  assert.equal(check.kind, 'refuse');
  assert.match(check.reason, new RegExp(
    `^\\$autonomia:afk does not start: the Claude Code /afk run of session ${ SESSION } is `
    + 'active in this repository until \\S+Z; type /afk off in that session first$', 'u',
  ));
  assert.deepEqual(listTree(place.home), before);
});

test('passes while a Claude Code run past its deadline stays in the state', async (t) => {
  const place = makePlace(t);
  const hook = makeHook(place, writeTranscript(t, [turnContext('workspace-write')]));

  writeClaudeRun(place, { profile: 'c0ffee12', origin: 'inline' }, { hoursAgo: 13 });

  assert.equal((await checkHost(hook, START, account('chatgpt'))).kind, 'pass');
});

test('reads the account of a throwaway Codex home through its server', live, async (t) => {
  const lab = makeLab(t);

  assert.equal(await readAccount(lab.cwd, lab.env), 'signed-out');

  const provider = await startProvider(lab, ['finish']);

  t.after(provider.close);

  assert.equal(await readAccount(lab.cwd, lab.env), 'custom-provider');

  const place = { home: join(lab.root, 'home'), repo: lab.cwd };
  const hook = { ...makeHook(place, writeTranscript(t, [turnContext('workspace-write')])),
    env: lab.env };
  const check = await checkHost(hook, START, () => readAccount(lab.cwd, lab.env));

  assert.equal(check.kind, 'refuse');
  assert.match(check.reason, /the account is custom-provider,/u);
  assert.deepEqual(await checkHost(hook, PAID, () => readAccount(lab.cwd, lab.env)), {
    kind: 'pass', billing: 'custom-provider', sandbox: 'workspace-write',
  });
});

test('refuses an incomplete latest turn instead of inheriting an earlier sandbox', async (t) => {
  const place = makePlace(t);
  const previous = turnContext('workspace-write');
  const latest
    = '{"type":"turn_context","payload":{"sandbox_policy":{"type":"danger-full-access"}}}';
  const hook = makeHook(place, writeTranscript(t, [previous, latest]));

  assert.equal((await checkHost(hook, START, account('chatgpt'))).kind, 'refuse');
  assert.equal(readTranscript(writeTranscript(t, [previous, '{"type":"turn_context","payl'])),
    undefined);
});

test('refuses a start after a torn last line before the context type ends', async (t) => {
  const place = makePlace(t);
  const path = writeTranscript(t, [turnContext('workspace-write'), '{"type":"turn_cont']);

  assert.equal((await checkHost(makeHook(place, path), START, account('chatgpt'))).kind, 'refuse');
});

test('names the approval policy a run does not support in the refusal', async (t) => {
  const place = makePlace(t);
  const check = (approval: unknown) => checkHost(
    makeHook(place, writeTranscript(t, [turnContext('workspace-write', approval)])), START,
    account('chatgpt'),
  );
  const refusal = (name: string) => ({
    kind: 'refuse',
    reason: `$autonomia:afk does not start: the approval policy is ${ name }, which a run does `
      + 'not support; start Codex with the approval policy on-request, then type $autonomia:afk '
      + 'again',
  });

  assert.deepEqual(await check('untrusted'), refusal('untrusted'));
  assert.deepEqual(await check({ granular: {} }), refusal('{"granular":{}}'));
  assert.deepEqual(await check({ granular: 'invalid' }), refusal('{"granular":"invalid"}'));
  assert.deepEqual(await check({ granular: { made_up: true } }),
    refusal('{"granular":{"made_up":true}}'));
});

test('reads no turn context with an unknown sandbox', (t) => {
  assert.equal(readTranscript(writeTranscript(t, [turnContext('unknown')])), undefined);
});
