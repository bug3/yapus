import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  splitCommands,
} from '../../../../../../../hooks/claude/shared/gates/gh/shell/split-commands.ts';

function literal(text: string): { text: string; isLiteral: boolean } {
  return { text, isLiteral: true };
}

test('reads single and double quotes as parts of one literal word', () => {
  assert.deepEqual(splitCommands('echo \'a b\' "c d"e'), {
    commands: [[literal('echo'), literal('a b'), literal('c de')]],
    isolated: [false],
    redirections: [],
  });
});

test('reads the escapes of double quotes and keeps other backslashes', () => {
  assert.deepEqual(splitCommands('echo "a\\"b\\\\c\\$d\\n"'), {
    commands: [[literal('echo'), literal('a"b\\c$d\\n')]],
    isolated: [false],
    redirections: [],
  });
});

test('makes a word with an expansion outside single quotes not literal', () => {
  assert.deepEqual(splitCommands('echo "$X" \'$Y\' `z` ~/f'), {
    commands: [[
      literal('echo'),
      { text: '$X', isLiteral: false },
      literal('$Y'),
      { text: '`z`', isLiteral: false },
      { text: '~/f', isLiteral: false },
    ]],
    isolated: [false],
    redirections: [],
  });
});

test('reads a backslash outside quotes as an escape and a line join', () => {
  assert.deepEqual(splitCommands('echo a\\ b \\\n  c'), {
    commands: [[literal('echo'), literal('a b'), literal('c')]],
    isolated: [false],
    redirections: [],
  });
});

test('splits on every operator and marks the commands that run apart', () => {
  assert.deepEqual(splitCommands('a; b && c || d | e & f\ng (h)'), {
    commands: [
      [literal('a')], [literal('b')], [literal('c')], [literal('d')], [literal('e')],
      [literal('f')], [literal('g')], [literal('h')],
    ],
    isolated: [false, false, false, true, true, false, false, true],
    redirections: [],
  });
});

test('drops a comment to the end of its line', () => {
  assert.deepEqual(splitCommands('echo a#b # gh pr create\necho c'), {
    commands: [[literal('echo'), literal('a#b')], [literal('echo'), literal('c')]],
    isolated: [false, false],
    redirections: [],
  });
});

test('keeps redirections out of the words and gives the files they open', () => {
  assert.deepEqual(splitCommands('gh pr create 2>&1 >out <in &>log'), {
    commands: [[literal('gh'), literal('pr'), literal('create')]],
    isolated: [false],
    redirections: [
      { operator: '>', word: literal('out'), command: 0 },
      { operator: '<', word: literal('in'), command: 0 },
      { operator: '&>', word: literal('log'), command: 0 },
    ],
  });
});

test('gives every operator that opens a file, without its file descriptor', () => {
  const split = splitCommands('a >>b 2>|c 3<>d &>>e >&f <<<g 0<&3 >&- 4>&5-');

  assert.deepEqual('failure' in split ? split : split.redirections, [
    { operator: '>>', word: literal('b'), command: 0 },
    { operator: '>|', word: literal('c'), command: 0 },
    { operator: '<>', word: literal('d'), command: 0 },
    { operator: '&>>', word: literal('e'), command: 0 },
    { operator: '>&', word: literal('f'), command: 0 },
  ]);
});

test('places a redirection in its command and one with no command before the next', () => {
  assert.deepEqual(splitCommands('> a; echo x >"$F" | tee b && >c'), {
    commands: [[literal('echo'), literal('x')], [literal('tee'), literal('b')]],
    isolated: [true, true],
    redirections: [
      { operator: '>', word: literal('a'), command: 0 },
      { operator: '>', word: { text: '$F', isLiteral: false }, command: 0 },
      { operator: '>', word: literal('c'), command: 2 },
    ],
  });
});

test('skips a heredoc body that holds a gh call and an apostrophe', () => {
  assert.deepEqual(splitCommands('cat <<\'EOF\' > b.md\ngh pr create it\'s\nEOF\necho done'), {
    commands: [[literal('cat')], [literal('echo'), literal('done')]],
    isolated: [false, false],
    redirections: [{ operator: '>', word: literal('b.md'), command: 0 }],
  });
});

test('ends a tab-stripped heredoc at a delimiter line after tabs', () => {
  assert.deepEqual(splitCommands('cat <<-END\n\tit\'s\n\tEND\necho done'), {
    commands: [[literal('cat')], [literal('echo'), literal('done')]],
    isolated: [false, false],
    redirections: [],
  });
});

test('fails on a quote that is not closed', () => {
  assert.deepEqual(splitCommands('gh pr create --title "feat(x): a'), {
    failure: 'a double quote is not closed',
  });
  assert.deepEqual(splitCommands('echo \'a'), { failure: 'a single quote is not closed' });
});

test('fails on a heredoc with no delimiter line', () => {
  assert.deepEqual(splitCommands('cat <<EOF\nbody'), {
    failure: 'a heredoc has no delimiter line',
  });
});
