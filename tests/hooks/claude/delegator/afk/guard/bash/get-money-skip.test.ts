import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getMoneySkip,
} from '../../../../../../../hooks/claude/delegator/afk/guard/bash/get-money-skip.ts';
import {
  guardReasons,
} from '../../../../../../../hooks/claude/delegator/afk/guard/bash/guard-reasons.ts';
import { readLineCommand } from './read-line-command.ts';

const { money } = guardReasons;
const SUBSCRIPTION = { authMethod: 'claude.ai', apiProvider: 'firstParty' };
const ON_SUBSCRIPTION = { billing: SUBSCRIPTION, nestedSessions: true };

test('passes a nested session on the subscription with nested sessions on', () => {
  for (const line of ['claude -p hi', 'claude', 'claude --model opus -p "fix it"']) {
    assert.equal(getMoneySkip(readLineCommand(line), ON_SUBSCRIPTION), undefined, line);
  }
});

test('skips a nested session on any other login', () => {
  const logins: readonly { authMethod: string; apiProvider: string }[] = [
    { authMethod: 'api-key', apiProvider: 'firstParty' },
    { authMethod: 'claude.ai', apiProvider: 'bedrock' },
    { authMethod: '', apiProvider: '' },
  ];

  for (const billing of logins) {
    const run = { billing, nestedSessions: true };

    assert.equal(getMoneySkip(readLineCommand('claude -p hi'), run), money.billed);
    assert.equal(getMoneySkip(readLineCommand('claude -p install'), run), money.billed);
  }
});

test('skips a nested session when nested sessions are off', () => {
  const run = { billing: SUBSCRIPTION, nestedSessions: false };

  assert.equal(getMoneySkip(readLineCommand('claude -p hi'), run), money.nestedOff);
});

test('passes a claude command that starts no session and any other program', () => {
  const run = { billing: SUBSCRIPTION, nestedSessions: false };
  const lines: readonly string[] = [
    'claude mcp list',
    'claude plugin install x',
    'claude --version',
    'claude doctor',
    'node claude.js',
    'echo claude -p hi',
  ];

  for (const line of lines) {
    assert.equal(getMoneySkip(readLineCommand(line), run), undefined, line);
  }
});
