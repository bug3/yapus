import assert from 'node:assert/strict';
import { mkdirSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { treeStamp } from '../../../hooks/shared/history/tree-stamp.ts';
import { runGit } from '../../helpers/run-git.ts';
import { makeLab } from '../fixtures/make-lab.ts';

// Sparse, so it takes no disk space, and too large to hash within the limit.
const SPARSE_BYTES = 64 * 1024 ** 3;

// A PATH whose git waits the given seconds before a status and runs the real
// git otherwise. The wait holds no pipe, so killing the script ends the call.
function slowStatus(root: string, seconds: number): string {
  const bin = join(root, 'bin');
  const path = process.env.PATH ?? '';

  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), '#!/bin/sh\n'
    + `case " $* " in *" status "*) sleep ${ String(seconds) } <&- >&- 2>&- ;; esac\n`
    + `PATH='${ path.replaceAll("'", "'\\''") }' exec git "$@"\n`, { mode: 0o755 });

  return `${ bin }:${ path }`;
}

test('stamps a tree whose Git status takes longer than a single Git call may', (t) => {
  const { cwd, root, env } = makeLab(t);
  const identity = projectIdentity(cwd, env);

  assert.equal(treeStamp(identity, { ...env, PATH: slowStatus(root, 6) }).changed, 0);
});

test('names Git status as the unfinished step when the stamp passes its limit', (t) => {
  const { cwd, root, env } = makeLab(t);
  const identity = projectIdentity(cwd, env);

  assert.throws(() => treeStamp(identity, { ...env, PATH: slowStatus(root, 12) }), {
    message: `Tree stamp incomplete after 8 s, at git status in ${ cwd }. `
      + 'Ignore or commit large or generated files, then retry',
  });
});

test('names the file being hashed when the stamp passes its limit', (t) => {
  const { cwd, env } = makeLab(t);
  const big = join(cwd, 'big');

  writeFileSync(big, '');
  truncateSync(big, SPARSE_BYTES);

  assert.throws(() => treeStamp(projectIdentity(cwd, env), env), {
    message: `Tree stamp incomplete after 8 s, at ${ big }. `
      + 'Ignore or commit large or generated files, then retry',
  });
});

test('names the untracked nested repository when its hashing passes the limit', (t) => {
  const { cwd, env } = makeLab(t);
  const nested = join(cwd, 'nested');
  const big = join(nested, 'big');

  runGit(['init', '-q', nested], cwd);
  writeFileSync(big, '');
  truncateSync(big, SPARSE_BYTES);

  assert.throws(() => treeStamp(projectIdentity(cwd, env), env), {
    message: `Tree stamp incomplete after 8 s in the untracked repository ${ nested }. `
      + 'Ignore it, add it as a submodule or move it out of the checkout, then retry',
  });
});
