import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  findPathWrites,
  readFindExecs,
  readFindStarts,
  type PathWrite,
} from '../../../../../../../hooks/claude/delegator/afk/guard/bash/find-path-writes.ts';
import { readLineCommand } from './read-line-command.ts';

// A write as text: `replace a`, `append a`, or `target d < a b`, with `through`
// for a target written through links.
function show(write: PathWrite): string {
  if (write.kind !== 'target') {
    return `${ write.kind } ${ write.word.text }`;
  }

  const sources = write.sources.map(({ text }) => text).join(' ');

  return `target ${ write.word.text } < ${ sources }${ write.isThroughLinks ? ' through' : '' }`;
}

test('finds the paths each command removes, replaces or appends to', () => {
  const cases: readonly (readonly [string, readonly string[]])[] = [
    ['rm -rf a b', ['replace a', 'replace b']],
    ['rmdir d', ['replace d']],
    ['unlink f', ['replace f']],
    ['mv a b d', ['target d < a b', 'replace a', 'replace b']],
    ['mv -t d a b', ['target d < a b', 'replace a', 'replace b']],
    ['cp -r a b', ['target b < a through']],
    ['cp --target-directory=d a', ['target d < a through']],
    ['ln -sf a b', ['target b < a']],
    ['ln -f a', ['target . < a']],
    ['ln -s a b', []],
    ['install -m 755 a /usr/local/bin/a', ['target /usr/local/bin/a < a']],
    ['install -d dir', []],
    ['truncate -s 0 a b', ['overwrite a', 'overwrite b']],
    ['tee a b', ['overwrite a', 'overwrite b']],
    ['tee -a a', ['append a']],
    ['tee --append a', ['append a']],
    ['sed -i s/a/b/ f g', ['replace f', 'replace g']],
    ['sed -i \'\' s/a/b/ f', ['replace f']],
    ['sed -i.bak -e s/a/b/ f', ['replace f']],
    ['sed -Ei s/a/b/ f', ['replace f']],
    ['sed --in-place s/a/b/ f', ['replace f']],
    ['sed s/a/b/ f', []],
    ['dd if=a of=b bs=1', ['overwrite b']],
    ['find build -name x -delete', ['search build']],
    ['find -L a b -delete', ['search a', 'search b']],
    ['find -delete', ['search .']],
    ['find build -name x', []],
    ['cat a', []],
  ];

  for (const [line, writes] of cases) {
    assert.deepEqual(findPathWrites(readLineCommand(line)).map(show), writes, line);
  }
});

test('reads the start paths of a find, . when it names none', () => {
  assert.deepEqual([
    readFindStarts(readLineCommand('find -L a b -name x').args).map(({ text }) => text),
    readFindStarts(readLineCommand('find -name x').args).map(({ text }) => text),
  ], [['a', 'b'], ['.']]);
});

test('reads each command a find runs, up to its ; or +', () => {
  const execs = readFindExecs(readLineCommand(
    'find a -exec rm {} + -execdir mv {} x \\; -ok cat {} \\; -okdir ls {} \\;',
  ));

  assert.deepEqual(execs.map(({ words, isInFileDirectory }) => [
    words.map(({ text }) => text).join(' '),
    isInFileDirectory,
  ]), [['rm {}', false], ['mv {} x', true], ['cat {}', false], ['ls {}', true]]);
  assert.deepEqual(readFindExecs(readLineCommand('rm -exec x \\;')), []);
});
