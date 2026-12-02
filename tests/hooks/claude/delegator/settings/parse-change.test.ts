import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseChange } from '../../../../../hooks/claude/delegator/settings/parse-change.ts';

test('returns the one value for the session', () => {
  assert.deepEqual(parseChange(['b'], parseLetter), { choice: 'b', isGlobal: false });
});

test('returns a global change with --global after the value', () => {
  assert.deepEqual(parseChange(['b', '--global'], parseLetter), { choice: 'b', isGlobal: true });
});

test('returns a global change with --global before the value', () => {
  assert.deepEqual(parseChange(['--global', 'b'], parseLetter), { choice: 'b', isGlobal: true });
});

test('refuses no arguments', () => {
  assert.equal(parseChange([], parseLetter), undefined);
});

test('refuses --global with no value', () => {
  assert.equal(parseChange(['--global'], parseLetter), undefined);
});

test('refuses two values', () => {
  assert.equal(parseChange(['a', 'b'], parseLetter), undefined);
});

test('refuses --global twice', () => {
  assert.equal(parseChange(['b', '--global', '--global'], parseLetter), undefined);
});

test('refuses an argument parse does not accept', () => {
  assert.equal(parseChange(['b', 'word'], parseLetter), undefined);
});

function parseLetter(arg: string): string | undefined {
  return /^[a-z]$/.test(arg) ? arg : undefined;
}
