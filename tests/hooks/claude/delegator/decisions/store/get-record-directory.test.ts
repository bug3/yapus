import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getRecordDirectory,
} from '../../../../../../hooks/claude/delegator/decisions/store/get-record-directory.ts';

test('names .yapus/decisions under CLAUDE_CONFIG_DIR over HOME', () => {
  assert.equal(
    getRecordDirectory({ CLAUDE_CONFIG_DIR: '/config', HOME: '/home/person' }),
    '/config/.yapus/decisions',
  );
});

test('names .yapus/decisions under .claude in HOME when CLAUDE_CONFIG_DIR is not set', () => {
  assert.equal(
    getRecordDirectory({ HOME: '/home/person' }),
    '/home/person/.claude/.yapus/decisions',
  );
});

test('gives none when neither variable is set', () => {
  assert.equal(getRecordDirectory({}), undefined);
});

test('gives none for a relative CLAUDE_CONFIG_DIR', () => {
  assert.equal(
    getRecordDirectory({ CLAUDE_CONFIG_DIR: '.claude', HOME: '/home/person' }),
    undefined,
  );
});

test('gives none for a relative HOME with no CLAUDE_CONFIG_DIR', () => {
  assert.equal(getRecordDirectory({ HOME: 'home/person' }), undefined);
});
