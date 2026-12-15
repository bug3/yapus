import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  foldCase,
  resolvePathPattern,
  resolvePathPrefix,
  resolvePathWord,
} from '../../../../../../../hooks/claude/autonomia/afk/guard/bash/resolve-path-word.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';

// Paths whose directories do not exist, which resolve as they are.
const HOME = '/no-such-home';
const CWD = '/no-such-work';

function literal(text: string): { text: string; isLiteral: boolean } {
  return { text, isLiteral: true };
}

function expanded(text: string): { text: string; isLiteral: boolean } {
  return { text, isLiteral: false };
}

test('resolves a literal path from cwd and a leading tilde to the home directory', () => {
  assert.deepEqual([
    resolvePathWord(literal('a/b.txt'), CWD, HOME),
    resolvePathWord(literal('/no-such-dir/../x'), CWD, HOME),
    resolvePathWord(expanded('~'), CWD, HOME),
    resolvePathWord(expanded('~/.ssh/config'), CWD, HOME),
    resolvePathWord(literal('~/x'), CWD, HOME),
  ], [
    '/no-such-work/a/b.txt',
    '/x',
    HOME,
    '/no-such-home/.ssh/config',
    '/no-such-work/~/x',
  ]);
});

test('tells no path for an expansion, a glob, ~user, an empty word or an unknown cwd', () => {
  const words: readonly (readonly [{ text: string; isLiteral: boolean }, string | undefined])[] = [
    [expanded('$X'), CWD],
    [expanded('~/$X'), CWD],
    [expanded('~other/x'), CWD],
    [literal('*.log'), CWD],
    [literal('a?.txt'), CWD],
    [literal('[ab].txt'), CWD],
    [literal('{build,dist}'), CWD],
    [literal('a{1..3}'), CWD],
    [literal(''), CWD],
    [literal('a.txt'), undefined],
  ];

  for (const [word, cwd] of words) {
    assert.equal(resolvePathWord(word, cwd, HOME), undefined, word.text);
  }
});

test('resolves the links of the directory and keeps a link at the end', (t) => {
  const root = realpathSync(makeTempDir(t));

  mkdirSync(join(root, 'real'));
  symlinkSync(join(root, 'real'), join(root, 'link'));

  assert.deepEqual([
    resolvePathWord(literal('link/a.txt'), root, HOME),
    resolvePathWord(literal('link'), root, HOME),
  ], [join(root, 'real', 'a.txt'), join(root, 'link')]);
});

test('follows a link before the .. after it, as the file system does', (t) => {
  const root = realpathSync(makeTempDir(t));

  mkdirSync(join(root, 'state', 'sessions'), { recursive: true });
  symlinkSync(join(root, 'state', 'sessions'), join(root, 'alias'));

  assert.deepEqual([
    resolvePathWord(literal('alias/../mode'), root, HOME),
    resolvePathWord(literal(`${ root }/alias/../mode`), CWD, HOME),
    resolvePathWord(literal('alias/..'), root, HOME),
    resolvePathWord(literal('real/../mode'), root, HOME),
    resolvePathWord(literal('../x'), join(root, 'alias'), HOME),
    resolvePathWord(expanded('~/alias/../mode'), CWD, root),
  ], [
    join(root, 'state', 'mode'),
    join(root, 'state', 'mode'),
    join(root, 'state'),
    join(root, 'mode'),
    join(root, 'state', 'x'),
    join(root, 'state', 'mode'),
  ]);
});

test('follows a link before the .. of a glob pattern, as the shell does', (t) => {
  const root = realpathSync(makeTempDir(t));
  const home = join(root, 'home');

  mkdirSync(join(home, 'x'), { recursive: true });
  symlinkSync(join(home, 'x'), join(root, 'l'));

  assert.deepEqual([
    resolvePathPattern(literal('l/../.s*/id_rsa'), root, HOME),
    resolvePathPattern(literal(`${ root }/l/../.s*/id_rsa`), CWD, HOME),
    resolvePathPattern(expanded('~/../.s*/id_rsa'), CWD, join(root, 'l')),
  ], [
    join(home, '.s*', 'id_rsa'),
    join(home, '.s*', 'id_rsa'),
    join(home, '.s*', 'id_rsa'),
  ]);
});

test('follows a link above a directory that does not exist yet', (t) => {
  const root = realpathSync(makeTempDir(t));

  mkdirSync(join(root, 'real'));
  symlinkSync(join(root, 'real'), join(root, 'link'));

  assert.deepEqual(
    resolvePathWord(literal('link/new/a.txt'), root, HOME),
    join(root, 'real', 'new', 'a.txt'),
  );
});

test('folds the case of a path only where the file system ignores case', () => {
  assert.deepEqual([
    foldCase('/Home/.SSH', 'darwin'),
    foldCase('/Home/.SSH', 'win32'),
    foldCase('/Home/.SSH', 'linux'),
  ], ['/home/.ssh', '/home/.ssh', '/Home/.SSH']);
});

test('resolves the text of a word before its first expansion', () => {
  assert.deepEqual([
    resolvePathPrefix(expanded('~/.ssh/id_*'), CWD, HOME),
    resolvePathPrefix(expanded('~/.aws/$f'), CWD, HOME),
    resolvePathPrefix(literal('logs/*.txt'), CWD, HOME),
    resolvePathPrefix(expanded('$X/a'), CWD, HOME),
    resolvePathPrefix(expanded('~/a.txt'), CWD, HOME),
    resolvePathPrefix(literal('~/.ssh/id_*'), CWD, HOME),
  ], [
    '/no-such-home/.ssh/id_',
    '/no-such-home/.aws',
    '/no-such-work/logs',
    undefined,
    undefined,
    '/no-such-work/~/.ssh/id_',
  ]);
});

test('reads a leading $HOME or ${HOME} as the home directory, and no other variable', () => {
  assert.deepEqual([
    resolvePathWord(expanded('$HOME/.ssh/config'), CWD, HOME),
    resolvePathWord(expanded('${HOME}'), CWD, HOME),
    resolvePathWord(expanded('$HOMEDIR/x'), CWD, HOME),
    resolvePathWord(literal('$HOME/x'), CWD, HOME),
    resolvePathPrefix(expanded('$HOME/.ssh/id_*'), CWD, HOME),
  ], ['/no-such-home/.ssh/config', HOME, undefined, undefined, '/no-such-home/.ssh/id_']);
});

test('gives the absolute pattern of a word whose only expansions are globs', () => {
  assert.deepEqual([
    resolvePathPattern(expanded('~/.s*/id_rsa'), CWD, HOME),
    resolvePathPattern(expanded('$HOME/.[an]*'), CWD, HOME),
    resolvePathPattern(literal('logs/*.txt'), CWD, HOME),
    resolvePathPattern(expanded('~/.s*/$f'), CWD, HOME),
    resolvePathPattern(expanded('~/notes.txt'), CWD, HOME),
    resolvePathPattern(literal('*.txt'), undefined, HOME),
  ], [
    '/no-such-home/.s*/id_rsa',
    '/no-such-home/.[an]*',
    '/no-such-work/logs/*.txt',
    undefined,
    undefined,
    undefined,
  ]);
});
