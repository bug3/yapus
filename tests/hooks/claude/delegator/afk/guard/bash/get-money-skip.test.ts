import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getApiKeySkip,
  getMoneySkip,
} from '../../../../../../../hooks/claude/delegator/afk/guard/bash/get-money-skip.ts';
import {
  guardReasons,
} from '../../../../../../../hooks/claude/delegator/afk/guard/bash/guard-reasons.ts';
import {
  splitCommands,
  type Word,
} from '../../../../../../../hooks/claude/gates/gh/shell/split-commands.ts';
import { readLineCommand } from './read-line-command.ts';

const { money } = guardReasons;
const SUBSCRIPTION = { authMethod: 'claude.ai', apiProvider: 'firstParty' };
const ON_SUBSCRIPTION = { billing: SUBSCRIPTION, nestedSessions: true };

// The words of the first simple command of a Bash line; a line that cannot
// be split throws.
function readWords(line: string): readonly Word[] {
  const split = splitCommands(line);

  if ('failure' in split) {
    throw new Error(`${ line }: ${ split.failure }`);
  }

  return split.commands[0] ?? [];
}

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

test('names an API key assigned before a program, by env too', () => {
  assert.equal(getApiKeySkip(readWords('ANTHROPIC_API_KEY=sk-test node bench.js')), money.apiKey);
  assert.equal(getApiKeySkip(readWords('env OPENAI_API_KEY=x python run.py')), money.apiKey);
  assert.equal(getApiKeySkip(readWords('sudo ANTHROPIC_API_KEY="$K" node a.js')), money.apiKey);
});

test('names an API key under any prefix and in any case', () => {
  assert.equal(getApiKeySkip(readWords('API_KEY=x node a.js')), money.apiKey);
  assert.equal(getApiKeySkip(readWords('my_api_key=x node a.js')), money.apiKey);
});

test('names a command of API key assignments alone', () => {
  assert.equal(getApiKeySkip(readWords('ANTHROPIC_API_KEY=x')), money.apiKey);
  assert.equal(getApiKeySkip(readWords('A=1 OPENAI_API_KEY=x')), money.apiKey);
});

test('names an export of an API key', () => {
  assert.equal(getApiKeySkip(readWords('export ANTHROPIC_API_KEY=x')), money.apiKey);
});

test('names a nested claude session that carries an API key', () => {
  assert.equal(getApiKeySkip(readWords('ANTHROPIC_API_KEY=x claude -p hi')), money.apiKey);
});

test('names an API key option among a program\'s words', () => {
  assert.equal(getApiKeySkip(readWords('node bench.js --with-api-key')), money.apiKey);
  assert.equal(getApiKeySkip(readWords('tool --api-key=x run')), money.apiKey);
  assert.equal(getApiKeySkip(readWords('tool --OPENAI-API-KEY x')), money.apiKey);
});

test('names an API key option written with underscores', () => {
  assert.equal(getApiKeySkip(readWords('tool --api_key x')), money.apiKey);
  assert.equal(getApiKeySkip(readWords('tool --api_key=x run')), money.apiKey);
  assert.equal(getApiKeySkip(readWords('node bench.js --with_api_key')), money.apiKey);
  assert.equal(getApiKeySkip(readWords('node bench.js --with_api_key=x')), money.apiKey);
});

test('names an API key option written in camel case', () => {
  assert.equal(getApiKeySkip(readWords('tool --apiKey x')), money.apiKey);
  assert.equal(getApiKeySkip(readWords('tool --apiKey=x run')), money.apiKey);
  assert.equal(getApiKeySkip(readWords('node bench.js --withApiKey')), money.apiKey);
  assert.equal(getApiKeySkip(readWords('node bench.js --withApiKey=x')), money.apiKey);
});

test('passes an API key name read as an operand', () => {
  assert.equal(getApiKeySkip(readWords('grep -rn ANTHROPIC_API_KEY hooks')), undefined);
  assert.equal(getApiKeySkip(readWords('echo ANTHROPIC_API_KEY')), undefined);
});

test('passes an API key option a search program reads as a pattern', () => {
  assert.equal(getApiKeySkip(readWords('rg -- --with-api-key docs')), undefined);
  assert.equal(getApiKeySkip(readWords('grep -e --api-key docs')), undefined);
  assert.equal(getApiKeySkip(readWords('git grep -n -- --api-key')), undefined);
  assert.equal(getApiKeySkip(readWords('git -C docs log -S --api-key')), undefined);
  assert.equal(getApiKeySkip(readWords('rg -- --with_api_key docs')), undefined);
  assert.equal(getApiKeySkip(readWords('grep -e --apiKey=x docs')), undefined);
  assert.equal(getApiKeySkip(readWords('git grep -n -- --withApiKey')), undefined);
});

test('leaves an API key option under xargs or find to the command they run', () => {
  assert.equal(getApiKeySkip(readWords('xargs rg -- --with-api-key docs')), undefined);
  assert.equal(getApiKeySkip(readWords('find docs -exec grep -l -- --api-key {} +')), undefined);
});

test('passes a file name that holds api-key, which is no API key option', () => {
  assert.equal(getApiKeySkip(readWords('node --test tests/api-key.test.ts')), undefined);
});

test('passes an empty API key assignment, which clears the key', () => {
  assert.equal(getApiKeySkip(readWords('ANTHROPIC_API_KEY= claude -p hi')), undefined);
  assert.equal(getApiKeySkip(readWords('ANTHROPIC_API_KEY="" claude -p hi')), undefined);
});

test('passes an env that unsets an API key', () => {
  assert.equal(getApiKeySkip(readWords('env -u ANTHROPIC_API_KEY npm test')), undefined);
});

test('passes a token under a name outside the API key forms', () => {
  assert.equal(getApiKeySkip(readWords('ANTHROPIC_AUTH_TOKEN=x node a.js')), undefined);
  assert.equal(getApiKeySkip(readWords('API_KEYS=x node a.js')), undefined);
});
