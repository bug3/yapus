import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  readConsolidateTexts,
  TEXTS_PATH,
} from '../../../../../../hooks/claude/memento/memory/consolidate/read-consolidate-texts.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

// A created line, a mark and a guide of the right form.
const START = 'C <mem path>\nM\nG <moves path> <moves path>\n';
const EXPECTED = 'does not hold five lines: a line with <mem path>, a line, a line with '
  + '<moves path> twice, a line, a line with <backup>';
const SKILL = join(
  import.meta.dirname, '..', '..', '..', '..', '..', '..', 'plugins', 'memento', 'skills',
  'organize', 'SKILL.md',
);

test('reads the created line, the mark, the guide, the listed and the done line in order', (t) => {
  const path = makeTexts(t, `${ START }L\nD <backup>\n`);

  assert.deepEqual(readConsolidateTexts(path), {
    kind: 'texts',
    texts: {
      created: 'C <mem path>',
      guideMark: 'M',
      guide: 'G <moves path> <moves path>',
      listed: 'L',
      done: 'D <backup>',
    },
  });
});

test('reads five lines from the shipped file', () => {
  assert.equal(readConsolidateTexts(TEXTS_PATH).kind, 'texts');
});

// The skill shows the person the output up to that line.
test('names the shipped mark of the guide in the organize skill', () => {
  const read = readConsolidateTexts(TEXTS_PATH);

  assert.ok(read.kind === 'texts');
  assert.ok(readFileSync(SKILL, 'utf8').includes(`the line \`${ read.texts.guideMark }\``));
});

test('fails on a file that is not on disk', (t) => {
  const read = readConsolidateTexts(join(makeTempDir(t), 'gone.md'));

  assert.ok(read.kind === 'failure');
  assert.match(read.detail, /^cannot read .*gone\.md: ENOENT/u);
});

test('fails on a file with no memory path, one moves path or two backups', (t) => {
  const noMemoryPath = makeTexts(t, 'C\nM\nG <moves path> <moves path>\nL\nD <backup>\n');
  const oneMovesPath = makeTexts(t, 'C <mem path>\nM\nG <moves path>\nL\nD <backup>\n');
  const twoBackups = makeTexts(t, `${ START }L\nD <backup> <backup>\n`);

  assert.deepEqual(
    [
      readConsolidateTexts(noMemoryPath),
      readConsolidateTexts(oneMovesPath),
      readConsolidateTexts(twoBackups),
    ],
    [
      { kind: 'failure', detail: `${ noMemoryPath } ${ EXPECTED }` },
      { kind: 'failure', detail: `${ oneMovesPath } ${ EXPECTED }` },
      { kind: 'failure', detail: `${ twoBackups } ${ EXPECTED }` },
    ],
  );
});

test('fails on a file with an empty mark, an empty listed line or a sixth line', (t) => {
  const noMark = makeTexts(t, 'C <mem path>\n\nG <moves path> <moves path>\nL\nD <backup>\n');
  const noListed = makeTexts(t, `${ START }\nD <backup>\n`);
  const sixLines = makeTexts(t, `${ START }L\nD <backup>\nmore\n`);

  assert.deepEqual(
    [
      readConsolidateTexts(noMark),
      readConsolidateTexts(noListed),
      readConsolidateTexts(sixLines),
    ],
    [
      { kind: 'failure', detail: `${ noMark } ${ EXPECTED }` },
      { kind: 'failure', detail: `${ noListed } ${ EXPECTED }` },
      { kind: 'failure', detail: `${ sixLines } ${ EXPECTED }` },
    ],
  );
});

function makeTexts(t: TestContext, text: string): string {
  const path = join(makeTempDir(t), 'consolidate.md');

  writeFileSync(path, text);

  return path;
}
