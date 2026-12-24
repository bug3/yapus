import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { proposal } from '../../../hooks/codex/orchestra/hybrid/proposal.ts';

function destination(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), 'yapus-proposal-'));

  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });

  return join(root, 'proposal');
}

test('adds a UTF-8 LF file and emits matching patch lines', (t) => {
  const folder = destination(t);
  const path = 'src/new.txt';
  const text = 'café\n*** End Patch\n\n';
  const patch = proposal(JSON.stringify({ files: [{ path, text }] }), [{ path }], folder);

  assert.equal(patch, '*** Begin Patch\n*** Add File: src/new.txt\n+café\n+*** End Patch\n+\n'
    + '*** End Patch');
  assert.equal(readFileSync(join(folder, path), 'utf8'), text);
});

test('updates a UTF-8 LF file and emits matching patch lines', (t) => {
  const folder = destination(t);
  const path = 'src/old.txt';
  const text = 'naïve\n';
  const patch = proposal(JSON.stringify({ files: [{ path, text }] }),
    [{ path, text: 'café\n\n' }], folder);

  assert.equal(patch, '*** Begin Patch\n*** Update File: src/old.txt\n@@\n-café\n-\n+naïve\n'
    + '*** End Patch');
  assert.equal(readFileSync(join(folder, path), 'utf8'), text);
});

test('updates an empty existing file instead of adding it', (t) => {
  const folder = destination(t);
  const path = 'empty.txt';
  const text = 'first line\n';
  const patch = proposal(JSON.stringify({ files: [{ path, text }] }),
    [{ path, text: '' }], folder);

  assert.equal(patch,
    '*** Begin Patch\n*** Update File: empty.txt\n@@\n+first line\n*** End Patch');
  assert.equal(readFileSync(join(folder, path), 'utf8'), text);
});

test('rolls back the first file when writing the second fails', (t) => {
  const folder = destination(t);
  const first = { path: 'nested/first.txt', text: 'first\n' };
  const blocked = { path: 'nested', text: 'second\n' };

  assert.throws(() => proposal(JSON.stringify({ files: [first, blocked] }),
    [{ path: first.path }, { path: blocked.path }], folder), /EISDIR|EEXIST/);
  assert.equal(existsSync(folder), false);
});

test('leaves a preexisting proposal folder and its contents alone', (t) => {
  const folder = destination(t);
  const path = 'keep.txt';

  mkdirSync(folder);
  writeFileSync(join(folder, path), 'keep\n');
  assert.throws(() => proposal(JSON.stringify({ files: [{ path, text: 'replace\n' }] }),
    [{ path }], folder), /EEXIST/);
  assert.equal(readFileSync(join(folder, path), 'utf8'), 'keep\n');
});

test('rejects CRLF in the snapshot before writing any files', (t) => {
  const folder = destination(t);
  const path = 'crlf.txt';

  assert.throws(() => proposal(JSON.stringify({ files: [{ path, text: 'new\n' }] }),
    [{ path, text: 'old\r\n' }], folder), /crlf\.txt.*original.*CRLF/);
  assert.equal(existsSync(folder), false);
});

test('rejects CRLF in the proposal', (t) => {
  const folder = destination(t);
  const path = 'crlf.txt';

  assert.throws(() => proposal(JSON.stringify({ files: [{ path, text: 'new\r\n' }] }),
    [{ path }], folder), /crlf\.txt.*proposed.*CRLF/);
  assert.equal(existsSync(folder), false);
});

test('rejects an unterminated last line in the snapshot', (t) => {
  const folder = destination(t);
  const path = 'unterminated.txt';

  assert.throws(() => proposal(JSON.stringify({ files: [{ path, text: 'new\n' }] }),
    [{ path, text: 'old' }], folder), /unterminated\.txt.*original.*final newline/);
  assert.equal(existsSync(folder), false);
});

test('rejects an unterminated last line in the proposal', (t) => {
  const folder = destination(t);
  const path = 'unterminated.txt';

  assert.throws(() => proposal(JSON.stringify({ files: [{ path, text: 'new' }] }),
    [{ path }], folder), /unterminated\.txt.*proposed.*final newline/);
  assert.equal(existsSync(folder), false);
});

test('rejects an unchanged file', (t) => {
  const folder = destination(t);
  const edit = { path: 'same.txt', text: 'same\n' };

  assert.throws(() => proposal(JSON.stringify({ files: [edit] }), [edit], folder),
    /same\.txt.*unchanged/);
  assert.equal(existsSync(folder), false);
});

test('rejects an empty replacement', (t) => {
  const folder = destination(t);
  const path = 'empty.txt';

  assert.throws(() => proposal(JSON.stringify({ files: [{ path, text: '' }] }),
    [{ path, text: 'old\n' }], folder), /empty\.txt.*empty/);
  assert.equal(existsSync(folder), false);
});

test('rejects an update with a trailing blank line that the patch tool may drop', (t) => {
  const folder = destination(t);
  const path = 'blank.txt';

  assert.throws(() => proposal(JSON.stringify({ files: [{ path, text: 'new\n\n' }] }),
    [{ path, text: 'old\n' }], folder), /blank\.txt.*trailing blank line/);
  assert.equal(existsSync(folder), false);
});

test('rejects a path outside the selection', (t) => {
  const folder = destination(t);
  const edit = { path: 'unselected.txt', text: 'new\n' };

  assert.throws(() => proposal(JSON.stringify({ files: [edit] }),
    [{ path: 'selected.txt' }], folder), /unselected\.txt.*selected/);
  assert.equal(existsSync(folder), false);
});

test('rejects traversal even when the path occurs in the snapshot', (t) => {
  const folder = destination(t);
  const path = '../escape.txt';

  assert.throws(() => proposal(JSON.stringify({ files: [{ path, text: 'new\n' }] }),
    [{ path }], folder), /\.\.\/escape\.txt.*relative/);
  assert.equal(existsSync(join(folder, path)), false);
  assert.equal(existsSync(folder), false);
});

test('rejects duplicate destinations before writing any files', (t) => {
  const folder = destination(t);
  const path = 'duplicate.txt';

  assert.throws(() => proposal(JSON.stringify({
    files: [{ path, text: 'one\n' }, { path, text: 'two\n' }],
  }), [{ path }], folder), /duplicate\.txt.*duplicate/);
  assert.equal(existsSync(folder), false);
});

test('rejects an ambiguous duplicate in the selection', (t) => {
  const folder = destination(t);
  const path = 'duplicate.txt';

  assert.throws(() => proposal(JSON.stringify({ files: [{ path, text: 'new\n' }] }),
    [{ path }, { path, text: 'old\n' }], folder), /duplicate\.txt.*ambiguous/);
  assert.equal(existsSync(folder), false);
});
