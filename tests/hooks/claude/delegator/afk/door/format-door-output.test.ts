import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatDoorOutput,
} from '../../../../../../hooks/claude/delegator/afk/door/format-door-output.ts';

test('gives PreToolUse an allow with no reason', () => {
  assert.equal(
    formatDoorOutput('PreToolUse', { kind: 'allow' }),
    '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow"}}',
  );
});

test('gives PreToolUse a deny with its reason', () => {
  assert.equal(
    formatDoorOutput('PreToolUse', { kind: 'deny', reason: 'r' }),
    '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny",'
      + '"permissionDecisionReason":"r"}}',
  );
});

test('gives PermissionRequest an allow behavior', () => {
  assert.equal(
    formatDoorOutput('PermissionRequest', { kind: 'allow' }),
    '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}',
  );
});

test('gives PermissionRequest a deny behavior with its message', () => {
  assert.equal(
    formatDoorOutput('PermissionRequest', { kind: 'deny', reason: 'r' }),
    '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny",'
      + '"message":"r"}}}',
  );
});
