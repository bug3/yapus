import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  formatRunText,
  type RunFacts,
  RUN_TEXT_TEMPLATE_PATH,
} from '../../../../../../hooks/claude/delegator/afk/command/format-run-text.ts';
import type {
  RunState,
} from '../../../../../../hooks/claude/delegator/afk/state/read-run-state.ts';
import { getRunState } from '../helpers/make-afk-run.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const STATE = getRunState('/work/app', 's1', '2026-11-30T11:23:04.539Z');
const FACTS: RunFacts = {
  state: STATE,
  dataDir: '/data',
  sessionId: 's1',
  branch: { kind: 'other', name: 'feat/x' },
  bugHunt: { kind: 'value', value: 'off', source: 'default', path: '/data/bug-hunt' },
};

test('fills every placeholder of the run text', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);

  assert.doesNotMatch(text, /\{[a-z-]+\}/u);
  assert.match(text, /^- Deadline: 2026-11-30T23:23:04\.539Z, 12 hours after the handover\.$/mu);
});

test('fills the limits the run is held to', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);

  assert.ok(text.includes('`limitSeconds` runs from 1 to 1800, is 600 when left out, and adds up '
    + 'to at most 1800 over all items:'));
  assert.ok(text.includes('- The run may launch 200 subagents,'));
  assert.ok(text.includes('still passes three times past the limit.'));
  assert.ok(text.includes('Give its Bash call a timeout of 600000 ms, or run it in the background '
    + 'when the `limitSeconds` of the command items add up to more than 600.'));
  assert.ok(text.includes('after three stops with no change, take another approach'));
});

test('gives the decision order as four steps with the record lines they write', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);
  const record = `bash ${ RUN_SH } claude/delegator/afk/record /data s1`;

  assert.match(text, /^## Decisions\n\n.+\n\n1\. A step the guard skips or refuses, as below: .+\n2\. The plan or the project: .+\n3\. A precedent: .+\n4\. Your own recommendation: .+\n\n/mu);
  assert.ok(text.includes(`run \`${ record } search "<words>" "<words>"\`, one quoted group of `
    + 'the question\'s key words in English and, when the person writes another language, one '
    + 'in that language;'));
  assert.ok(text.includes('take its answer, with `--source precedent --precedents <id>,<id>`, '
    + 'the ids as the search printed them.'));
  assert.ok(text.includes('or the search finds no row or fails, take your recommendation, with '
    + 'no `--source`; the report marks it as without precedent. Go on with the work.'));
  assert.ok(text.includes(`Record the decision with \`${ record } decide --subject <text> `
    + '--choice <text> --reason <text> --way-back <text>` and its step\'s `--source`;'));
  assert.ok(text.includes(`propose that rule: \`${ record } propose --rule <text> --scope `
    + 'project|all --reason <text> [--decisions <row>,<row>]`, with the decision rows `decide` '
    + 'printed that the rule comes from.'));
  assert.doesNotMatch(text, /take your own recommendation/iu);
});

test('gives the record and finish command lines with absolute paths', () => {
  assert.equal(
    formatRunText('{record}\n{finish}', FACTS),
    `bash ${ RUN_SH } claude/delegator/afk/record /data s1\n`
      + `bash ${ RUN_SH } claude/delegator/afk/finish /data s1`,
  );
});

test('quotes a data dir the shell would split or expand', () => {
  assert.equal(
    formatRunText('{record}', { ...FACTS, dataDir: '/my data/it\'s $HOME' }),
    `bash ${ RUN_SH } claude/delegator/afk/record '/my data/it'\\''s $HOME' s1`,
  );
});

test('gives the hours of a quarter-hour run', () => {
  const state = { ...STATE, deadline: '2026-11-30T11:38:04.539Z' };

  assert.equal(formatRunText('{hours}', { ...FACTS, state }), '0.25');
});

test('names the plan the prompt log gives', () => {
  const state: RunState = { ...STATE, plan: '2026-11/the-plan', planSource: 'prompt-log' };

  assert.equal(
    formatRunText('{plan}', { ...FACTS, state }),
    '`/work/app/.yapus/plans/2026-11/the-plan/plan.md`, the plan this session wrote last.',
  );
});

test('names the candidate plan for the main agent to confirm', () => {
  const state: RunState = { ...STATE, plan: '2026-11/the-plan', planSource: 'candidate' };

  assert.equal(
    formatRunText('{plan}', { ...FACTS, state }),
    'none in the prompt log, since delegator is off in this session; the newest plan is '
      + '`/work/app/.yapus/plans/2026-11/the-plan/plan.md`. Take it as the run\'s plan when the '
      + 'conversation is about it; otherwise record with `decide` that the run has no plan.',
  );
});

test('says the run has no plan', () => {
  assert.equal(
    formatRunText('{plan}', FACTS),
    'none; the finish list comes from the conversation and the handover text.',
  );
});

test('asks for a branch of the project\'s convention on the default branch', () => {
  assert.equal(
    formatRunText('{branch}', { ...FACTS, branch: { kind: 'default', name: 'main' } }),
    '`main`, the default branch. Before your first commit, open a branch named by the '
      + 'project\'s convention and name it in your next message; no commit of this run lands '
      + 'on `main`.',
  );
});

test('names another branch and a detached HEAD', () => {
  assert.deepEqual(
    [
      formatRunText('{branch}', FACTS),
      formatRunText('{branch}', { ...FACTS, branch: { kind: 'detached' } }),
    ],
    ['`feat/x`; commit on it.', 'none, HEAD is detached.'],
  );
});

test('allows nested sessions on a claude.ai subscription', () => {
  assert.equal(
    formatRunText('{nested}', FACTS),
    'allowed: this session runs on a claude.ai subscription, whose limits are not money.',
  );
});

test('skips nested sessions the person turned off', () => {
  const state = { ...STATE, nestedSessions: false };

  assert.equal(
    formatRunText('{nested}', { ...FACTS, state }),
    'skipped: the person turned them off for this run with `--no-nested`.',
  );
});

test('skips nested sessions as money on a login billed otherwise', () => {
  const state = { ...STATE, billing: { authMethod: 'apiKey', apiProvider: 'firstParty' } };

  assert.equal(
    formatRunText('{nested}', { ...FACTS, state }),
    'skipped as money: this session\'s login reads `apiKey` with `firstParty`, which is '
      + 'billed otherwise than a claude.ai subscription.',
  );
});

test('skips nested sessions as money when the login could not be read', () => {
  const state = { ...STATE, billing: { authMethod: 'unknown', apiProvider: 'unknown' } };

  assert.equal(
    formatRunText('{nested}', { ...FACTS, state }),
    'skipped as money: `claude auth status` could not tell this session\'s login, so it counts '
      + 'as billed.',
  );
});

test('names the bug hunt switch and its source', () => {
  const bugHunt = {
    kind: 'value',
    value: 'on',
    source: 'global',
    path: '/data/bug-hunt',
  } as const;

  assert.deepEqual(
    [formatRunText('{bug-hunt}', { ...FACTS, bugHunt }), formatRunText('{bug-hunt}', FACTS)],
    ['on (global)', 'off (default)'],
  );
});

test('names the bug hunt file that holds no state', () => {
  const bugHunt = { kind: 'invalid', path: '/data/sessions/s1.bug-hunt' } as const;

  assert.equal(
    formatRunText('{bug-hunt}', { ...FACTS, bugHunt }),
    '`/data/sessions/s1.bug-hunt` holds no bug hunt state',
  );
});

test('gives the handover text as a code block whose fence outlasts its backticks', () => {
  const state = { ...STATE, text: 'run ```x``` and {plan}' };

  assert.deepEqual(
    [formatRunText('{text}', { ...FACTS, state }), formatRunText('{text}', FACTS)],
    ['````\nrun ```x``` and {plan}\n````', 'None.'],
  );
});
