import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getCredentialsSkip,
  isCredentialPath,
  listCredentialPlaces,
  matchCredentialPlace,
  touchesCredentialPlace,
} from '../../../../../../../hooks/claude/delegator/afk/guard/bash/get-credentials-skip.ts';
import {
  guardReasons,
} from '../../../../../../../hooks/claude/delegator/afk/guard/bash/guard-reasons.ts';
import { readLineCommand } from './read-line-command.ts';

const HOME = '/home/someone';

test('skips every command that touches credentials', () => {
  const lines: readonly string[] = [
    'security find-generic-password -s x -w',
    'security add-internet-password -s x',
    'security unlock-keychain',
    'security export -k login.keychain',
    'gh auth login',
    'gh auth token',
    'git credential fill',
    'git credential-osxkeychain get',
    'ssh-keygen -t ed25519',
    'ssh-add key',
    'gpg --gen-key',
    'gpg --full-generate-key',
    'gpg --list-secret-keys',
    'gpg --import key.asc',
    'gpg2 --export-secret-keys',
    'aws configure',
    'aws --profile p configure set region x',
    'gcloud auth login',
    'npm login',
    'npm adduser',
    'docker login',
    'claude auth login',
    'claude setup-token',
  ];

  const reason = guardReasons.credentials.command;

  for (const line of lines) {
    assert.equal(getCredentialsSkip(readLineCommand(line)), reason, line);
  }
});

test('passes commands that touch no credentials', () => {
  const lines: readonly string[] = [
    'security help',
    'gh pr view 3',
    'git config user.name',
    'ssh host ls',
    'gpg --verify a.sig a',
    'aws s3 ls',
    'gcloud config list',
    'npm install',
    'docker build .',
    'claude -p hi',
    'echo gh auth login',
  ];

  for (const line of lines) {
    assert.equal(getCredentialsSkip(readLineCommand(line)), undefined, line);
  }
});

test('names the directories and files of credentials under the home directory', () => {
  const paths: readonly (readonly [string, boolean])[] = [
    ['.ssh', true],
    ['.ssh/config', true],
    ['.aws/credentials', true],
    ['.config/gh/hosts.yml', true],
    ['.netrc', true],
    ['.npmrc', true],
    ['.sshd/x', false],
    ['.config/ghost', false],
    ['.npmrc.bak', false],
    ['project/.npmrc', false],
  ];

  for (const [path, isCredential] of paths) {
    const isFound = isCredentialPath(join(HOME, path), HOME, (written) => written);

    assert.equal(isFound, isCredential, path);
  }
});

test('names a path under the place a linked directory of credentials points at', () => {
  const toReal = (written: string): string => written.replace('/.ssh', '/dotfiles/ssh');

  assert.deepEqual([
    isCredentialPath(join(HOME, 'dotfiles', 'ssh', 'config'), HOME, toReal),
    isCredentialPath(join(HOME, 'dotfiles', 'other'), HOME, toReal),
  ], [true, false]);
});

test('lists the places of credentials as written and with their links resolved', () => {
  const toReal = (written: string): string => written.replace('/.ssh', '/dotfiles/ssh');

  assert.deepEqual(listCredentialPlaces(HOME, toReal), {
    directories: [
      join(HOME, '.ssh'),
      join(HOME, 'dotfiles', 'ssh'),
      join(HOME, '.aws'),
      join(HOME, '.aws'),
      join(HOME, '.config', 'gh'),
      join(HOME, '.config', 'gh'),
    ],
    files: [
      join(HOME, '.netrc'),
      join(HOME, '.netrc'),
      join(HOME, '.npmrc'),
      join(HOME, '.npmrc'),
    ],
  });
});

test('tells a path that is a place of credentials or holds one', () => {
  const toReal = (written: string): string => written;
  const paths: readonly (readonly [string, boolean])[] = [
    [HOME, true],
    [join(HOME, '.config'), true],
    [join(HOME, '.ssh', 'config'), true],
    ['/', true],
    [join(HOME, 'projects'), false],
    [join(HOME, '.configx'), false],
  ];

  for (const [path, isTouching] of paths) {
    assert.equal(touchesCredentialPlace(path, HOME, toReal), isTouching, path);
  }
});

test('matches a glob against the places of credentials alone', () => {
  const toReal = (written: string): string => written;

  assert.deepEqual([
    matchCredentialPlace(join(HOME, '.s*', 'id_rsa'), HOME, toReal),
    matchCredentialPlace(join(HOME, '.{aws,x}'), HOME, toReal),
    matchCredentialPlace(join(HOME, '.*rc'), HOME, toReal),
    matchCredentialPlace(join(HOME, '*'), HOME, toReal),
    matchCredentialPlace(join(HOME, '.c*'), HOME, toReal),
    matchCredentialPlace(join(HOME, 'notes', '*.md'), HOME, toReal),
    matchCredentialPlace(join(HOME, '{.gitconfig,.ssh/config}'), HOME, toReal),
    matchCredentialPlace(join(HOME, '{.netrc,x}'), HOME, toReal),
    matchCredentialPlace(join(HOME, '{.gitconfig,notes/a}'), HOME, toReal),
  ], [
    join(HOME, '.ssh'),
    join(HOME, '.aws'),
    join(HOME, '.netrc'),
    undefined,
    undefined,
    undefined,
    join(HOME, '.ssh'),
    join(HOME, '.netrc'),
    undefined,
  ]);
});
