import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  runGit, runGitWithin, withoutLocalGitVariables,
} from '../../../../hooks/shared/git/run-git.ts';
import { makeTempRepo } from '../../../helpers/make-temp-repo.ts';
import { runGit as runTestGit } from '../../../helpers/run-git.ts';

// Git's own messages in one language, whatever the machine's locale.
const ENV = { ...process.env, LC_ALL: 'C' };
const AUTHOR = { GIT_AUTHOR_NAME: 'Env Author', GIT_AUTHOR_EMAIL: 'env@example.invalid' };
// What the narrower filter leaves: its caller's identity and config files.
const KEPT = {
  ...AUTHOR,
  GIT_AUTHOR_DATE: '2026-12-17T00:00:00Z',
  GIT_COMMITTER_NAME: 'Env Committer',
  GIT_COMMITTER_EMAIL: 'committer@example.invalid',
  GIT_COMMITTER_DATE: '2026-12-17T00:00:00Z',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
};
const LIMIT_MS = 5000;

test('returns what a refused command wrote to stderr', (t) => {
  const run = runGit(['rev-parse', '--verify', 'missing'], makeTempRepo(t), ENV);

  assert.equal(run.status, 128);
  assert.equal(run.stderr, 'fatal: Needed a single revision\n');
});

test('returns an empty stderr for a command that wrote none', (t) => {
  assert.equal(runGit(['rev-parse', '--git-dir'], makeTempRepo(t), ENV).stderr, '');
});

test('drops the variables Git names as local to a repository and no identity or config file',
  (t) => {
    const local = runTestGit(['rev-parse', '--local-env-vars'], makeTempRepo(t)).trim()
      .split('\n');
    const env = { ...Object.fromEntries(local.map((name) => [name, 'set'])), ...KEPT };

    assert.ok(local.includes('GIT_INDEX_FILE'));
    assert.deepEqual(withoutLocalGitVariables(env), KEPT);
  });

test('runs git with the variables a given filter leaves', (t) => {
  const git = runGitWithin(LIMIT_MS, withoutLocalGitVariables);
  const run = git(['var', 'GIT_AUTHOR_IDENT'], makeTempRepo(t), { ...ENV, ...AUTHOR });

  assert.match(run.stdout, /^Env Author <env@example\.invalid> /);
});

test('runs git without the Git variables of its caller when no filter is given', (t) => {
  const run = runGit(['var', 'GIT_AUTHOR_IDENT'], makeTempRepo(t), { ...ENV, ...AUTHOR });

  assert.match(run.stdout, /^yapus test <test@example\.invalid> /);
});
