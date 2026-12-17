import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shellPaths } from '../../../hooks/codex/ordo/paths/shell-paths.ts';

test('reads only explicit file operands in simple quoted or ranged reads', () => {
  assert.deepEqual(shellPaths('cat "src/a b.ts" src/b.md'), ['src/a b.ts', 'src/b.md']);
  assert.deepEqual(shellPaths("sed -n '2,8p' 'src/b.ts'"), ['src/b.ts']);
  assert.deepEqual(shellPaths('head -n 4 -- src/a.ts'), ['src/a.ts']);
  assert.deepEqual(shellPaths('rg -n "x.ts" src/a.ts src/b.ts'), ['src/a.ts', 'src/b.ts']);
  assert.deepEqual(shellPaths('cd src && cat words.ts'), ['src/words.ts']);
});

test('collects reads across literal && commands and skips echo operands', () => {
  assert.deepEqual(shellPaths('cat src/words.ts && echo done'), ['src/words.ts']);
  assert.deepEqual(shellPaths('echo skip.ts&&cat a.ts&&tail -n 2 b.ts'), ['a.ts', 'b.ts']);
  assert.deepEqual(shellPaths('cd "src dir"&&head -n 4 a.ts&&rg -e x b.ts'),
    ['src dir/a.ts', 'src dir/b.ts']);
  assert.deepEqual(shellPaths('cat "a && b.ts"&&echo "done && more"'), ['a && b.ts']);
  assert.deepEqual(shellPaths("echo 'a && b' && cat 'src/a b.ts'"), ['src/a b.ts']);
  assert.deepEqual(shellPaths('cat a\\ b.ts&&echo done'), ['a b.ts']);
});

test('never treats a zsh directory stack position as a literal cd path', () => {
  assert.equal(shellPaths('cd +1 && cat words.ts'), undefined);
  assert.equal(shellPaths('cd +0&&cat words.ts&&echo done'), undefined);
  assert.equal(shellPaths('cd "+012" && cat words.ts'), undefined);
  assert.equal(shellPaths("cd +'01' && cat words.ts"), undefined);
  assert.equal(shellPaths('cd -1 && cat words.ts'), undefined);
  assert.deepEqual(shellPaths('cd ./+1 && cat words.ts'), ['+1/words.ts']);
  assert.deepEqual(shellPaths('cd +1/ && cat words.ts'), ['+1/words.ts']);
  assert.deepEqual(shellPaths('cd +1x && cat words.ts'), ['+1x/words.ts']);
  assert.deepEqual(shellPaths('cat +1/words.ts'), ['+1/words.ts']);
});

test('rejects zsh command path expansion but preserves literal equals signs', () => {
  assert.equal(shellPaths('cat =ls'), undefined);
  assert.equal(shellPaths('cat a.ts && head =node'), undefined);
  assert.equal(shellPaths('cd =ls && cat words.ts'), undefined);
  assert.deepEqual(shellPaths('cat "=ls" ./=ls x=y.ts'), ['=ls', './=ls', 'x=y.ts']);
});

test('rejects the whole chain when a command is unknown, dynamic or incomplete', () => {
  assert.equal(shellPaths('cat a.ts && node change.ts'), undefined);
  assert.equal(shellPaths('cat a.ts && echo $(pwd)'), undefined);
  assert.equal(shellPaths('cat a.ts && echo "$HOME"'), undefined);
  assert.equal(shellPaths('cat a.ts && echo done | cat b.ts'), undefined);
  assert.equal(shellPaths('cat a.ts && echo done > out.ts'), undefined);
  assert.equal(shellPaths('cat a.ts && sed -i s/A/B/ b.ts'), undefined);
  assert.equal(shellPaths('cat a.ts && rg PATTERN'), undefined);
  assert.equal(shellPaths('cat a.ts && cat'), undefined);
  assert.equal(shellPaths('cat a.ts && echo "unfinished'), undefined);
});

test('uses shell blanks and preserves escaped trailing spaces', () => {
  assert.equal(shellPaths('cat a.ts && echo\u00a0done'), undefined);
  assert.equal(shellPaths('cat a.ts && echo done\0'), undefined);
  assert.equal(shellPaths('cd\u00a0src && cat file.ts'), undefined);
  assert.deepEqual(shellPaths('cat a.ts && echo done\\ '), ['a.ts']);
  assert.deepEqual(shellPaths('  cd src\t&& cat a\u00a0b.ts\t&& cat x\\ '),
    ['src/a\u00a0b.ts', 'src/x ']);
});

test('rejects malformed chains, misplaced cd and chains without reads', () => {
  assert.equal(shellPaths('&&cat a.ts'), undefined);
  assert.equal(shellPaths('cat a.ts&&'), undefined);
  assert.equal(shellPaths('cat a.ts && && echo done'), undefined);
  assert.equal(shellPaths('cat a.ts&&&echo done'), undefined);
  assert.equal(shellPaths('cat a.ts && cd src && cat b.ts'), undefined);
  assert.equal(shellPaths('cd src && cd nested && cat a.ts'), undefined);
  assert.equal(shellPaths('cd - && cat a.ts && echo done'), undefined);
  assert.equal(shellPaths('cd src && cat a.ts && cat /b.ts'), undefined);
  assert.equal(shellPaths('cd "src\\" && cat a.ts'), undefined);
  assert.equal(shellPaths('echo done'), undefined);
  assert.equal(shellPaths('echo a.ts && echo b.ts'), undefined);
});

test('never infers a safe read from scripts, substitutions or partial parsing', () => {
  assert.equal(shellPaths('eval "cat hidden.ts"'), undefined);
  assert.equal(shellPaths('cat $(find .)'), undefined);
  assert.equal(shellPaths('cat file.ts | node change.ts'), undefined);
  assert.equal(shellPaths('sed -i s/A/B/ src/a.ts'), undefined);
  assert.equal(shellPaths('rg PATTERN'), undefined);
});
