import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  readSorting,
} from '../../../../../../hooks/claude/memento/memory/sorting/read-sorting.ts';
import {
  readGateText,
} from '../../../../../../hooks/claude/memento/gates/memory/read-gate-text.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const PATHS = { memory: '/p/.yapus/memory', personRules: '/h/.claude/.yapus/memory/rules' };

test('reads the approved line with the file name and the order with both paths', () => {
  const sorting = readSorting(PATHS);

  assert.ok(sorting.kind === 'text');
  assert.deepEqual(readGateText('x.md', PATHS), {
    kind: 'text',
    text: [
      'yapus memento memory: x.md is not written: it is new in auto memory, whose MEMORY.md loads in every session; sort the fact first, and write no MEMORY.md line for it unless step 6 fits.',
      sorting.text,
    ].join('\n'),
  });
});

test('names by its number the step of the order for what every session needs', () => {
  const gateText = readGateText('x.md', PATHS);

  assert.ok(gateText.kind === 'text');

  const [firstLine = '', ...order] = gateText.text.split('\n');
  const [, stepNumber = ''] = /unless step (\d+) fits\.$/u.exec(firstLine) ?? [];

  assert.match(
    order.find((line) => line.startsWith(`${ stepNumber }. `)) ?? '',
    /^\d+\. Every session needs it: /u,
  );
});

test('leaves no placeholder of the file or of either path in the text', () => {
  const gateText = readGateText('x.md', PATHS);

  assert.ok(gateText.kind === 'text');
  assert.doesNotMatch(gateText.text, /<file>|<mem path>|<person rules>/u);
});

test('keeps a dollar sign of the file name as it is', () => {
  const gateText = readGateText('x$&.md', PATHS);

  assert.ok(gateText.kind === 'text');
  assert.match(gateText.text, /^yapus memento memory: x\$&\.md is not written:/u);
});

test('fails on a text file that is not on disk', (t) => {
  const gateText = readGateText('x.md', PATHS, join(makeTempDir(t), 'gone.md'));

  assert.ok(gateText.kind === 'failure');
  assert.match(gateText.detail, /^cannot read .*gone\.md: ENOENT/u);
});
