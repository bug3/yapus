import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  readExtractTarget,
} from '../../../../../../../hooks/claude/delegator/afk/guard/bash/read-extract-target.ts';
import { readLineCommand } from './read-line-command.ts';

test('reads the directory a tar -x or an unzip without -n extracts into', () => {
  const cases: readonly (readonly [string, string | undefined])[] = [
    ['tar -xzf a.tgz', '.'],
    ['tar xf a.tar', '.'],
    ['tar -xf a.tar -C out', 'out'],
    ['tar --extract --file a.tar --directory=out', 'out'],
    ['tar -f a.tar -x', '.'],
    ['tar -cf a.tar -C /tmp/x .', undefined],
    ['tar -tvf a.tar', undefined],
    ['unzip a.zip', '.'],
    ['unzip -o a.zip -d out', 'out'],
    ['unzip -n a.zip', undefined],
    ['unzip -qn a.zip -d out', undefined],
    ['unzip -l a.zip', undefined],
    ['unzip -t a.zip', undefined],
    ['unzip -p a.zip f', undefined],
    ['unzip -c a.zip f', undefined],
    ['unzip -Z a.zip', undefined],
    ['unzip -d out/l a.zip', 'out/l'],
    ['zip a.zip x', undefined],
  ];

  for (const [line, target] of cases) {
    assert.equal(readExtractTarget(readLineCommand(line))?.text, target, line);
  }
});
