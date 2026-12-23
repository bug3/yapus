import assert from 'node:assert/strict';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  readEndPoint,
  writeEndPoint,
} from '../../../../../../hooks/claude/autonomia/afk/undo/read-end-point.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const END = {
  point: {
    branch: undefined,
    head: 'a'.repeat(40),
    refs: {},
    index: 'b'.repeat(40),
    workingTree: 'c'.repeat(40),
  },
  backups: 'undo_2026-11-30T22-00-00Z',
  absent: ['/elsewhere/new.txt'],
  restored: 'd'.repeat(40),
};

test('reads back the end point it writes, leaving no staging file', (t) => {
  const directory = makeTempDir(t);
  const path = writeEndPoint(join(directory, 'refs_end.json'), END);

  assert.deepEqual([readEndPoint(path), readdirSync(directory)], [END, ['refs_end.json']]);
});

test('reads an end point an earlier version wrote without the commit it restored', (t) => {
  const path = join(makeTempDir(t), 'refs_end.json');
  const { restored, ...earlier } = END;

  writeFileSync(path, JSON.stringify(earlier));

  assert.equal(restored.length, 40);
  assert.deepEqual(readEndPoint(path), { ...earlier, restored: undefined });
});

test('throws for a restored commit that is no object id', (t) => {
  const path = join(makeTempDir(t), 'refs_end.json');

  writeFileSync(path, JSON.stringify({ ...END, restored: '--output=x' }));

  assert.throws(() => readEndPoint(path), {
    message: `${ path } holds no end point: point, backups, absent`,
  });
});

test('gives undefined when there is no file', (t) => {
  assert.equal(readEndPoint(join(makeTempDir(t), 'refs_end.json')), undefined);
});

test('throws naming the file when it holds another form or no JSON', (t) => {
  const directory = makeTempDir(t);
  const shape = join(directory, 'shape.json');
  const text = join(directory, 'text.json');

  writeFileSync(shape, JSON.stringify({ point: END.point, backups: END.backups }));
  writeFileSync(text, 'not json');

  assert.throws(() => readEndPoint(shape), {
    message: `${ shape } holds no end point: point, backups, absent`,
  });
  assert.throws(() => readEndPoint(text), {
    message: `${ text } holds no end point: point, backups, absent`,
  });
});
