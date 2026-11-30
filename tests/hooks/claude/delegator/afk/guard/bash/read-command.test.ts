import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  GIT_VALUED_OPTIONS,
  readOperands,
  readOptionValue,
  readShellString,
  readSubcommand,
  readXargsCommand,
} from '../../../../../../../hooks/claude/delegator/afk/guard/bash/read-command.ts';
import { readLineCommand } from './read-line-command.ts';

function texts(words: readonly { text: string }[]): string[] {
  return words.map(({ text }) => text);
}

test('reads the program after assignments, keywords and prefix words with their options', () => {
  const cases: readonly (readonly [string, string, readonly string[]])[] = [
    ['git push', 'git', ['push']],
    ['/usr/bin/git push', 'git', ['push']],
    ['A=1 B=2 git push', 'git', ['push']],
    ['sudo -u root env -i A=1 nohup time nice -n 5 git push', 'git', ['push']],
    ['! command exec -a x git push', 'git', ['push']],
    ['then gh pr create', 'gh', ['pr', 'create']],
    ['timeout 60 git push', 'git', ['push']],
    ['timeout -k 5 -s KILL 60 git push', 'git', ['push']],
    ['stdbuf -o L caffeinate -i doas -u root git push', 'git', ['push']],
  ];

  for (const [line, name, args] of cases) {
    const command = readLineCommand(line);

    assert.deepEqual([command.name, texts(command.args)], [name, args], line);
  }
});

test('reads the subcommand after the options of its program and their values', () => {
  const subcommand = readSubcommand(
    readLineCommand('git -C dir -c a=b --no-pager push origin'),
    GIT_VALUED_OPTIONS,
  );

  assert.deepEqual(
    [subcommand?.name, texts(subcommand?.args ?? []), texts(subcommand?.lead ?? [])],
    ['push', ['origin'], ['-C', 'dir', '-c', 'a=b', '--no-pager']],
  );
  assert.equal(readSubcommand(readLineCommand('gh --version'), []), undefined);
});

test('reads operands around options, option values and --', () => {
  const { args } = readLineCommand('cp -t dir -r a -- -b -');

  assert.deepEqual(texts(readOperands(args, ['-t'])), ['a', '-b', '-']);
});

test('reads the value of the last named option in each spelling', () => {
  const cases: readonly (readonly [string, string | undefined])[] = [
    ['curl -X PUT u', 'PUT'],
    ['curl -XDELETE u', 'DELETE'],
    ['curl --request=PATCH u', 'PATCH'],
    ['curl --request POST -X GET u', 'GET'],
    ['curl -s u', undefined],
  ];

  for (const [line, value] of cases) {
    const { args } = readLineCommand(line);

    assert.equal(readOptionValue(args, ['-X', '--request'])?.text, value, line);
  }
});

test('reads the string of a shell -c, and none for a file or another program', () => {
  const cases: readonly (readonly [string, string | undefined])[] = [
    ['bash -c \'git push\'', 'git push'],
    ['sh -ec "a; b" name', 'a; b'],
    ['zsh -o pipefail -lc x', 'x'],
    ['bash -- script.sh', undefined],
    ['bash script.sh', undefined],
    ['bash --norc script.sh', undefined],
    ['node -c x', undefined],
  ];

  for (const [line, text] of cases) {
    assert.equal(readShellString(readLineCommand(line))?.text, text, line);
  }
});

test('reads the command of xargs after its options, and none for another program', () => {
  assert.deepEqual([
    texts(readXargsCommand(readLineCommand('xargs -0 -n 1 -I {} rm {}')) ?? []),
    texts(readXargsCommand(readLineCommand('xargs')) ?? []),
    readXargsCommand(readLineCommand('rm x')),
  ], [['rm', '{}'], [], undefined]);
});
