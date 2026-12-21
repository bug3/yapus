import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';

const MAIN = join(import.meta.dirname, 'main.ts');
const USAGE = 'test:affected: takes no argument or --base <commit>; '
  + 'run it as npm run test:affected [-- --base <commit>]\n';

test('refuses an unknown argument with exit code 2', () => {
  assert.deepEqual(runMain(['--all']), { status: 2, stderr: USAGE });
});

test('refuses --base without a value with exit code 2', () => {
  assert.deepEqual(runMain(['--base']), { status: 2, stderr: USAGE });
});

test('refuses a --base value that starts with a hyphen with exit code 2', () => {
  assert.deepEqual(runMain(['--base', '--output=/tmp/x']), { status: 2, stderr: USAGE });
});

test('refuses an empty --base value with exit code 2', () => {
  assert.deepEqual(runMain(['--base', '']), { status: 2, stderr: USAGE });
});

test('refuses an argument after the --base value with exit code 2', () => {
  assert.deepEqual(runMain(['--base', 'HEAD', 'extra']), { status: 2, stderr: USAGE });
});

test('refuses a --base range, which is no commit, with exit code 2', () => {
  assert.deepEqual(runMain(['--base', 'HEAD~1..HEAD']), {
    status: 2,
    stderr: 'test:affected: HEAD~1..HEAD names no commit; pass --base <commit>\n',
  });
});

function runMain(args: readonly string[]): { status: number | null; stderr: string } {
  const run = spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8', timeout: 10_000 });

  return { status: run.status, stderr: run.stderr };
}
