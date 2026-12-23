import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { execWithInput, spawnWithInput } from '../../../../hooks/shared/spawn/spawn-with-input.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';

const TIMEOUT_MS = 10000;
const LARGE_BYTES = 1200000;

test('gives the child its whole input as a file, which nothing has to write', () => {
  const report = 'const s = require("fs"); process.stdout.write('
    + '`${ s.fstatSync(0).isFile() } ${ s.readFileSync(0).length }`)';
  const run = spawnWithInput(process.execPath, ['-e', report], {
    input: 'x'.repeat(LARGE_BYTES), encoding: 'utf8', timeout: TIMEOUT_MS,
  });

  assert.deepEqual([run.status, run.stdout, run.stderr], [0, `true ${ String(LARGE_BYTES) }`, '']);
});

test('returns the stdout of a command that exits 0', () => {
  const answer = execWithInput('cat', [], {
    input: 'é\0b', encoding: 'utf8', timeout: TIMEOUT_MS,
  });

  assert.equal(answer, 'é\0b');
});

test('throws on a command that exits with another code', () => {
  assert.throws(() => execWithInput('sh', ['-c', 'cat >/dev/null; exit 3'], {
    input: 'x', timeout: TIMEOUT_MS,
  }), { status: 3 });
});

test('gives a child with no input an empty stdin', () => {
  const run = spawnWithInput('cat', [], { encoding: 'utf8', timeout: TIMEOUT_MS });

  assert.deepEqual([run.status, run.stdout], [0, '']);
});

test('keeps the stdout and stderr the caller names', () => {
  const run = spawnWithInput('sh', ['-c', 'cat; echo e >&2'], {
    input: 'x', stdio: ['pipe', 'ignore', 'pipe'], encoding: 'utf8', timeout: TIMEOUT_MS,
  });

  assert.equal(JSON.stringify([run.stdout, run.stderr]), '[null,"e\\n"]');
});

test('leaves no file of the input behind', (t) => {
  const directory = makeTempDir(t);
  const saved = process.env.TMPDIR;

  t.after(() => {
    if (saved === undefined) {
      delete process.env.TMPDIR;
    } else {
      process.env.TMPDIR = saved;
    }
  });
  process.env.TMPDIR = directory;
  spawnWithInput('cat', [], { input: 'x', timeout: TIMEOUT_MS });

  assert.deepEqual(readdirSync(directory), []);
});
