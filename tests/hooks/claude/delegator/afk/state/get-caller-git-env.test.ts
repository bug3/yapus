import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getCallerGitEnv,
} from '../../../../../../hooks/claude/delegator/afk/state/get-caller-git-env.ts';

const KEPT = {
  PATH: '/usr/bin',
  GIT_CONFIG_GLOBAL: '/home/me/moved.gitconfig',
  GIT_CONFIG_PARAMETERS: "'user.name'='me'",
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'user.email',
  GIT_CONFIG_VALUE_0: 'me@example.invalid',
  GIT_AUTHOR_NAME: 'me',
  GIT_COMMITTER_EMAIL: 'me@example.invalid',
};
const REDIRECTING = {
  GIT_ALTERNATE_OBJECT_DIRECTORIES: '/elsewhere/objects',
  GIT_COMMON_DIR: '/elsewhere/.git',
  GIT_DIR: '/elsewhere/.git',
  GIT_INDEX_FILE: '/elsewhere/.git/index',
  GIT_NAMESPACE: 'other',
  GIT_OBJECT_DIRECTORY: '/elsewhere/.git/objects',
  GIT_PREFIX: 'src/',
  GIT_WORK_TREE: '/elsewhere',
};

test('keeps the caller\'s git configuration, identity and other variables', () => {
  assert.deepEqual(getCallerGitEnv(KEPT), KEPT);
});

test('drops the variables that point git at another repository, work tree or index', () => {
  assert.deepEqual(getCallerGitEnv({ ...KEPT, ...REDIRECTING }), KEPT);
});
