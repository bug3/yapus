import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getPersonRules,
  getRecordDirectory,
  NO_CONFIG_DIRECTORY,
} from '../../../../../../hooks/claude/shared/decisions/store/get-record-directory.ts';

test('names the machine store\'s decisions under HOME with CLAUDE_CONFIG_DIR set', () => {
  assert.equal(
    getRecordDirectory({ CLAUDE_CONFIG_DIR: '/config', HOME: '/home/person' }),
    '/home/person/.yapus/user-data/decisions',
  );
});

test('names the machine store\'s decisions under HOME when CLAUDE_CONFIG_DIR is not set', () => {
  assert.equal(
    getRecordDirectory({ HOME: '/home/person' }),
    '/home/person/.yapus/user-data/decisions',
  );
});

test('gives none when neither variable is set', () => {
  assert.equal(getRecordDirectory({}), undefined);
});

test('gives none when HOME is not set with CLAUDE_CONFIG_DIR set', () => {
  assert.equal(getRecordDirectory({ CLAUDE_CONFIG_DIR: '/config' }), undefined);
});

test('names HOME first in why there is no decision record directory', () => {
  assert.equal(
    NO_CONFIG_DIRECTORY,
    'HOME is not set or not an absolute path, or CLAUDE_CONFIG_DIR is set and not an absolute '
      + 'path',
  );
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

test('gives none for a relative HOME with CLAUDE_CONFIG_DIR set', () => {
  assert.equal(getRecordDirectory({ CLAUDE_CONFIG_DIR: '/config', HOME: 'home' }), undefined);
});

test('names the person\'s rules beside the decisions', () => {
  assert.equal(
    getPersonRules({ CLAUDE_CONFIG_DIR: '/config', HOME: '/home/person' }),
    '/home/person/.yapus/user-data/rules',
  );
});
