import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getCredentialsSkip,
  isCodexPlugin,
  isCredentialPath,
  listCredentialPlaces,
  matchCredentialPlace,
  touchesCredentialPlace,
} from '../../../../../../../hooks/claude/autonomia/afk/guard/bash/get-credentials-skip.ts';
import {
  guardReasons,
} from '../../../../../../../hooks/claude/autonomia/afk/guard/bash/guard-reasons.ts';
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
    'codex login',
    'codex logout',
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
    ['.codex', true],
    ['.codex/auth.json', true],
    ['.codex/plugins/cache/yapus/autonomia/1.0.0/hooks/run.sh', true],
    ['.netrc', true],
    ['.npmrc', true],
    ['.sshd/x', false],
    ['.config/ghost', false],
    ['.codexrc', false],
    ['.npmrc.bak', false],
    ['project/.npmrc', false],
  ];

  for (const [path, isCredential] of paths) {
    const isFound = isCredentialPath(join(HOME, path), HOME, (written) => written);

    assert.equal(isFound, isCredential, path);
  }
});

test('tells a path among the plugins Codex installed, as written or through a link', () => {
  const toReal = (written: string): string => written.replace('/.codex', '/dotfiles/codex');
  const paths: readonly (readonly [string, boolean])[] = [
    ['.codex/plugins/cache/yapus/autonomia/1.0.0/hooks/run.sh', true],
    ['dotfiles/codex/plugins/cache/yapus', true],
    ['.codex/plugins/cached/x', false],
    ['.codex/plugins', false],
    ['.codex/auth.json', false],
  ];

  for (const [path, isPlugin] of paths) {
    assert.equal(isCodexPlugin(join(HOME, path), HOME, toReal), isPlugin, path);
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
      join(HOME, '.codex'),
      join(HOME, '.codex'),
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
    join(HOME, '.codex'),
    undefined,
    join(HOME, '.ssh'),
    join(HOME, '.netrc'),
    undefined,
  ]);
});

test('takes a pattern whose braces pass the cap as one that may name credentials', () => {
  const pattern = '/srv/project/{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}';

  assert.equal(matchCredentialPlace(pattern, HOME, (written) => written), pattern);
});

test('takes a pattern with nested braces past the cap as one that may name credentials', () => {
  const pattern = join(HOME, '{{x}a,.ssh}', '{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}');

  assert.equal(matchCredentialPlace(pattern, HOME, (written) => written), pattern);
});

test('takes a brace with no comma whose lists pass the cap as naming credentials', () => {
  const pattern = '/srv/{{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}}';

  assert.equal(matchCredentialPlace(pattern, HOME, (written) => written), pattern);
});

test('takes the lists after an open brace past the cap as naming credentials', () => {
  const pattern = '/srv/{{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}';

  assert.equal(matchCredentialPlace(pattern, HOME, (written) => written), pattern);
});

test('reads every pattern of a word whose braces give the cap and no more', () => {
  // 64 names, the place of credentials last.
  const names = '{n01,n02,n03,n04,n05,n06,n07,n08,n09,n10,n11,n12,n13,n14,n15,n16,n17,'
    + 'n18,n19,n20,n21,n22,n23,n24,n25,n26,n27,n28,n29,n30,n31,n32,n33,n34,'
    + 'n35,n36,n37,n38,n39,n40,n41,n42,n43,n44,n45,n46,n47,n48,n49,n50,n51,'
    + 'n52,n53,n54,n55,n56,n57,n58,n59,n60,n61,n62,n63,.ssh}';
  const pattern = join(HOME, names);

  assert.equal(matchCredentialPlace(pattern, HOME, (written) => written), join(HOME, '.ssh'));
});
