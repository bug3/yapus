import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readSessionRun } from '../../../../hooks/codex/autonomia/afk/read-session-run.ts';
import { runGit } from '../../../helpers/run-git.ts';
import { activeRun } from '../../../../hooks/shared/afk/active-run.ts';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import {
  getRunConflict,
} from '../../../../hooks/claude/autonomia/afk/command/get-run-conflict.ts';
import {
  appendRunRow,
} from '../../../../hooks/claude/autonomia/afk/record/append-run-row.ts';
import {
  readRunRows,
} from '../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import {
  CLAUDE_SESSION, getContext, getMessage, HOUR_MS, makePlace, markDeadRun, picked, readMarker,
  readRun, REPOSITORY_MARKER, SESSION, stateDir, type, withContextusOnly, writeClaudeRun,
  writeMarker,
} from './helpers/make-place.ts';

const CONTEXT_LIMIT = 6000;
const STATE_MARKER = 'afk-active';
// The input Codex gives a session started by codex exec --ephemeral.
const EPHEMERAL: unknown = JSON.parse('{"transcript_path":null}');
const CODEX_CONFLICT = 'A Codex AFK run owns this repository. End or recover it before starting '
  + 'here';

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
  assert.match(context, /Skip .*R<n>.*D<n>/u);
  assert.match(context, /Skip `record judge F<n>`.*Stop prepares/u);
  assert.match(context, /diff-reviewer.*finishItem.*result/u);
  assert.match(readFileSync(runText, 'utf8'), /^# \/afk run\n/u);
  assert.equal(context.includes('# /afk run'), false);
  assert.match(getMessage(answer), /^\$autonomia:afk started the run /u);
  assert.doesNotMatch(getMessage(answer), /danger-full-access/u);
});

test('warns the person and the main agent when starting without a sandbox', async (t) => {
  const place = makePlace(t);

  writeFileSync(place.transcript, JSON.stringify({
    type: 'turn_context',
    payload: { approval_policy: 'never', sandbox_policy: { type: 'danger-full-access' } },
  }));

  const answer = await type(place, '$autonomia:afk go', {
    input: { permission_mode: 'bypassPermissions' },
  });

  assert.match(getMessage(answer), /^\$autonomia:afk started the run /u);
  assert.match(getMessage(answer), /danger-full-access disables the Codex sandbox/u);
  assert.match(getContext(answer), /danger-full-access disables the Codex sandbox/u);
  assert.doesNotMatch(getMessage(answer), /a write the sandbox rejects/u);
  assert.equal(readSessionRun(stateDir(place), SESSION).kind, 'active');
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

test('announces a run whose repository marker cannot be written', async (t) => {
  const place = makePlace(t);

  // The marker's writer drafts it here, and a folder takes no text.
  mkdirSync(join(place.repo, `${ REPOSITORY_MARKER }.${ String(process.pid) }`));

  const answer = await type(place, '$autonomia:afk go');

  assert.ok(getContext(answer).includes(join(readRun(place).runDirectory, 'run.md')));
  assert.match(getMessage(answer), /^\$autonomia:afk started the run .* The repository marker could /u);
  assert.match(getMessage(answer), /Claude Code is not kept from starting in this repository: \S/u);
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

test('has Claude Code refuse a start until the Codex run is off', async (t) => {
  const place = makePlace(t);
  const claudeDir = join(place.home, '.yapus/user-data/state/claude/default/inline');
  const target = { dataDir: claudeDir, sessionId: CLAUDE_SESSION };
  const request = { env: place.env, time: new Date().toISOString() };

  await type(place, '$autonomia:afk go');

  assert.equal(activeRun(place.repo, place.env), true);
  assert.equal(getRunConflict(target, place.repo, request), CODEX_CONFLICT);

  await type(place, '$autonomia:afk off');

  assert.equal(activeRun(place.repo, place.env), false);
  assert.equal(getRunConflict(target, place.repo, request), undefined);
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

test('clears the project\'s marker past its deadline before a start elsewhere', async (t) => {
  const place = makePlace(t);
  const { repo } = makePlace(t);

  markDeadRun(place);

  const answer = await type(place, '$autonomia:afk go', { input: { cwd: repo } });
  const marker = readMarker(place);

  assert.match(getMessage(answer), /^\$autonomia:afk started the run /u);
  assert.ok(isRecord(marker));
  assert.equal(marker.session, SESSION);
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

test('ignores a plain /afk undo and /autonomia:afk status and runs no program', async (t) => {
  const place = makePlace(t);

  assert.equal(await type(place, '/afk undo'), undefined);
  assert.equal(await type(place, '/autonomia:afk status'), undefined);
  assert.equal(existsSync(stateDir(place)), false);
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

  assert.match(note,
    /mcp__yapus_orchestra__start.*mcp__yapus_orchestra__result.*this session/u);
  assert.equal(saved, readFileSync(printed, 'utf8'));
  assert.ok(saved.startsWith(`# /afk run\n\n${ note }`));
});
