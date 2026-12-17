import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runGit } from '../../../../hooks/shared/git/run-git.ts';
import { makeTempRepo } from '../../../helpers/make-temp-repo.ts';

// Git's own messages in one language, whatever the machine's locale.
const ENV = { ...process.env, LC_ALL: 'C' };

test('returns what a refused command wrote to stderr', (t) => {
  const run = runGit(['rev-parse', '--verify', 'missing'], makeTempRepo(t), ENV);

  assert.equal(run.status, 128);
  assert.equal(run.stderr, 'fatal: Needed a single revision\n');
});

test('returns an empty stderr for a command that wrote none', (t) => {
  assert.equal(runGit(['rev-parse', '--git-dir'], makeTempRepo(t), ENV).stderr, '');
});
