import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getReadyCommands,
  getSubPlanCommands,
  getUnlockCommand,
} from '../../../../../../hooks/claude/delegator/afk/report/get-ready-commands.ts';

// A default branch origin has, which a waiting branch merges from there.
const MAIN = { name: 'main', isOnOrigin: true } as const;

test('pushes the branch and opens its pull request in one line, merges it in another', () => {
  assert.deepEqual(getReadyCommands('feat/afk-run'), {
    push: 'git push -u origin feat/afk-run && gh pr create --fill',
    merge: 'gh pr merge feat/afk-run',
  });
});

test('quotes a branch the shell would read otherwise', () => {
  assert.deepEqual(getReadyCommands("it's$x;y"), {
    push: "git push -u origin 'it'\\''s$x;y' && gh pr create --fill",
    merge: "gh pr merge 'it'\\''s$x;y'",
  });
});

test('gives no commands for a branch whose name starts with a dash', () => {
  assert.equal(getReadyCommands('-x'), undefined);
});

test('runs the commands of a branch in the worktree that holds it', () => {
  const branch = {
    name: 'feat/x-a', place: { kind: 'worktree', path: "/work/it's here" }, waitsFor: [],
  } as const;

  assert.deepEqual(getSubPlanCommands(branch, MAIN, '/work/root'), {
    push: "cd '/work/it'\\''s here' && git push -u origin feat/x-a && gh pr create --fill",
    merge: 'gh pr merge feat/x-a',
  });
});

test('switches the project root to a sub-plan branch checked out nowhere before its push', () => {
  const branch = { name: 'feat/x-a', place: { kind: 'none' }, waitsFor: [] } as const;

  assert.deepEqual(getSubPlanCommands(branch, MAIN, "/work/it's root"), {
    push: "cd '/work/it'\\''s root' && git worktree prune && git switch feat/x-a "
      + '&& git push -u origin feat/x-a && gh pr create --fill',
    merge: 'gh pr merge feat/x-a',
  });
});

test('prunes the worktree records before it switches to a branch checked out nowhere', () => {
  const branch = { name: 'feat/x-b', place: { kind: 'none' }, waitsFor: ['feat/x-a'] } as const;

  assert.deepEqual(getSubPlanCommands(branch, MAIN, '/work/root'), {
    push: 'cd /work/root && git worktree prune && git switch feat/x-b '
      + '&& git fetch origin && git merge --no-edit origin/main '
      + '&& git push -u origin feat/x-b && gh pr create --fill',
    merge: 'gh pr merge feat/x-b',
  });
});

test('switches the project root back to its own sub-plan branch before its push', () => {
  const branch = { name: 'feat/x-a', place: { kind: 'root' }, waitsFor: [] } as const;

  assert.deepEqual(getSubPlanCommands(branch, MAIN, '/work/root'), {
    push: 'cd /work/root && git switch feat/x-a '
      + '&& git push -u origin feat/x-a && gh pr create --fill',
    merge: 'gh pr merge feat/x-a',
  });
});

test('merges the default branch from origin into a waiting branch before its push', () => {
  const branch = { name: 'feat/x-b', place: { kind: 'root' }, waitsFor: ['feat/x-a'] } as const;

  assert.deepEqual(getSubPlanCommands(branch, { name: "it's", isOnOrigin: true }, '/work/root'), {
    push: 'cd /work/root && git switch feat/x-b '
      + "&& git fetch origin && git merge --no-edit 'origin/it'\\''s' "
      + '&& git push -u origin feat/x-b && gh pr create --fill',
    merge: 'gh pr merge feat/x-b',
  });
});

test('merges the default branch with no editor', () => {
  const branch = {
    name: 'feat/x-b', place: { kind: 'worktree', path: '/work/x-b' }, waitsFor: ['feat/x-a'],
  } as const;

  assert.deepEqual(getSubPlanCommands(branch, MAIN, '/work/root'), {
    push: 'cd /work/x-b && git fetch origin && git merge --no-edit origin/main '
      + '&& git push -u origin feat/x-b && gh pr create --fill',
    merge: 'gh pr merge feat/x-b',
  });
});

test('merges no origin branch the remote lacks', () => {
  const branch = { name: 'feat/x-b', place: { kind: 'root' }, waitsFor: ['feat/x-a'] } as const;

  assert.deepEqual(getSubPlanCommands(branch, { name: 'main', isOnOrigin: false }, '/work/root'), {
    push: 'cd /work/root && git switch feat/x-b '
      + '&& git push -u origin feat/x-b && gh pr create --fill',
    merge: 'gh pr merge feat/x-b',
  });
});

test('merges no default branch into a waiting branch when it could not be read', () => {
  const branch = { name: 'feat/x-b', place: { kind: 'root' }, waitsFor: ['feat/x-a'] } as const;

  assert.deepEqual(getSubPlanCommands(branch, undefined, '/work/root'), {
    push: 'cd /work/root && git switch feat/x-b '
      + '&& git push -u origin feat/x-b && gh pr create --fill',
    merge: 'gh pr merge feat/x-b',
  });
});

test('gives no commands for a sub-plan branch whose name starts with a dash', () => {
  const branch = { name: '-x', place: { kind: 'none' }, waitsFor: [] } as const;

  assert.equal(getSubPlanCommands(branch, MAIN, '/work/root'), undefined);
});

test('quotes the path of a locked worktree to unlock where the shell needs it', () => {
  assert.deepEqual(
    [getUnlockCommand('/work/x-a'), getUnlockCommand('/my work/x-a')],
    ['git worktree unlock /work/x-a', "git worktree unlock '/my work/x-a'"],
  );
});
