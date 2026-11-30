import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getReadyCommands,
} from '../../../../../../hooks/claude/delegator/afk/report/get-ready-commands.ts';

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
