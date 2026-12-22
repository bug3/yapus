import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeTempDir } from '../helpers/make-temp-dir.ts';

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

const PARTS = ['tsc', 'eslint', 'npm'] as const;
const FILE = 'tests/affected/main.test.ts';

test('starts all three together and prints each part in one block', (t) => {
  const run = runParts(makeTempDir(t), 'pass');

  assert.equal(run.status, 0);
  assert.match(run.stderr, /^test:affected: 1 of 1 test files selected/mu);
  assert.equal(run.stdout, block('tsc') + block('eslint') + block('npm'));
});

test('shows the selected tests before a types failure', (t) => {
  const run = runParts(makeTempDir(t), 'tsc');

  assert.equal(run.status, 2);
  assert.equal(run.stdout, block('eslint') + block('npm') + block('tsc'));
});

test('fails when the selected tests fail', (t) => {
  const run = runParts(makeTempDir(t), 'npm');

  assert.equal(run.status, 2);
  assert.equal(run.stdout, block('tsc') + block('eslint') + block('npm'));
});

test('an interrupt stops all three commands and the test worker', (t) => {
  const dir = makeTempDir(t);
  const run = runParts(dir, 'interrupt');

  assert.equal(run.status, 2);

  for (const name of [...PARTS, 'worker']) {
    const pid = Number(readFileSync(join(dir, `${ name }.pid`), 'utf8'));

    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  }
});

function block(name: string): string {
  return `test:affected: ${ name === 'npm' ? 'tests' : name }\n${ name } start\n${ name } end\n`;
}

function runParts(dir: string, scenario: string) {
  symlinkSync(join(import.meta.dirname, '..'), join(dir, 'tests'));
  mkdirSync(join(dir, 'node_modules'));
  symlinkSync(dir, join(dir, 'node_modules', '.bin'));
  writeFileSync(join(dir, 'git'), `#!/bin/sh
case "$1 $3" in
  rev-parse*) echo HEAD ;;
  diff*) printf 'M\\0${ FILE }\\0' ;;
  "ls-files --cached") printf '${ FILE }\\0' ;;
esac
`, { mode: 0o755 });

  // No part can finish until all three have started.
  for (const name of PARTS) {
    writeFileSync(join(dir, name), `#!/bin/sh
cd "$STUBS" || exit 1
echo ${ name } start
echo $$ > ${ name }.pid
for part in tsc eslint npm; do
  attempts=100
  while [ ! -s "$part.pid" ]; do
    attempts=$((attempts - 1))
    [ "$attempts" -gt 0 ] || exit 1
    sleep 0.02
  done
done
if [ "${ name }" = npm ]; then
  [ "$*" = "run test:files -- ${ FILE }" ] || exit 1
  if [ "$SCENARIO" = interrupt ]; then
    sleep 5 &
    echo $! > worker.pid
    kill -INT "$PPID"
    wait
  fi
fi
if [ "$SCENARIO" = interrupt ]; then exec sleep 5; fi
echo ${ name } end >&2
[ "$SCENARIO" != ${ name } ]
`, { mode: 0o755 });
  }

  const main = join(dir, 'tests', 'affected', 'main.ts');

  return spawnSync(process.execPath, ['--preserve-symlinks-main', main, '--base', 'HEAD'], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${ dir }:/bin:/usr/bin`, STUBS: dir, SCENARIO: scenario },
    timeout: 10_000,
  });
}
