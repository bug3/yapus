import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  MAX_CHARACTERS as POINTER_MAX_CHARACTERS,
} from '../../../../hooks/claude/delegator/afk/recall/get-pointer.ts';
import {
  MAX_CHARACTERS as DECISIONS_MAX_CHARACTERS,
  START_TEXT_PATH as DECISIONS_TEXT_PATH,
} from '../../../../hooks/claude/delegator/decisions/start/get-context.ts';
import {
  MAX_CHARACTERS as HANDOVER_MAX_CHARACTERS,
} from '../../../../hooks/claude/delegator/memory/handover/get-handover.ts';
import { CAP_CHARACTERS } from '../../../../hooks/claude/delegator/memory/start/get-context.ts';
import {
  MAX_CHARACTERS,
  POLICY_PATH,
  readPolicy,
} from '../../../../hooks/claude/delegator/policy/get-context.ts';
import { BUDGET_CHARACTERS } from '../../../../hooks/claude/delegator/recall/format-recall.ts';

// The three add context at compact in an afk run, and Claude Code may cap
// their sum at 10,000 characters, so the three together keep a margin under
// it.
test('keeps the policy, the recall budget and the afk pointer under 9,000 characters', () => {
  const policy = readPolicy(POLICY_PATH);

  assert.ok(policy.kind === 'text');
  assert.ok(policy.text.length + BUDGET_CHARACTERS + POINTER_MAX_CHARACTERS < 9000);
});

// The memory list is a hook of its own, measured at startup to be capped
// apart from the other two.
test('keeps the cap of the memory list under the cap on one hook\'s context', () => {
  const cap: number = CAP_CHARACTERS;

  assert.ok(cap < MAX_CHARACTERS);
});

// A hand-over is the context of one hook at a call.
test('keeps the bound of a rule hand-over under the cap on one hook\'s context', () => {
  const bound: number = HANDOVER_MAX_CHARACTERS;

  assert.ok(bound < MAX_CHARACTERS);
});

// The decisions start is a hook of its own at every start.
test('keeps the cap of the decisions start under the cap on one hook\'s context', () => {
  const cap: number = DECISIONS_MAX_CHARACTERS;

  assert.ok(cap < MAX_CHARACTERS);
});

// The cap counts the start text before its paths are filled in, so a long
// path cannot fail the start; this test holds the text to it.
test('keeps the decisions start text within its cap', () => {
  const template = readFileSync(DECISIONS_TEXT_PATH, 'utf8').trimEnd();

  assert.ok(template.length <= DECISIONS_MAX_CHARACTERS, String(template.length));
});
