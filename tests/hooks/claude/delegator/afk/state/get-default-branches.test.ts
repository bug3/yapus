import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, type TestContext, test } from 'node:test';
import {
  getDefaultBranch,
  getDefaultBranches,
  isDefaultBranch,
  readDefaults,
} from '../../../../../../hooks/claude/delegator/afk/state/get-default-branches.ts';
import {
  getDefaultBranches as getHookDefaultBranches,
  isDefaultBranch as isHookDefaultBranch,
} from '../../../../../../hooks/git/branch/get-default-branches.ts';
import { makeTempRepo } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { setRemoteHead } from '../../../../git/branch/set-remote-head.ts';

// The run's git runner keeps the caller's config files, so the machine's own
// init.defaultBranch would reach both functions; an empty home hides it.
const callerEnv = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
const HOME = mkdtempSync(join(tmpdir(), 'yapus-home-'));

before(() => {
  process.env.HOME = HOME;
  process.env.XDG_CONFIG_HOME = join(HOME, '.config');
});

after(() => {
  for (const [name, value] of Object.entries(callerEnv)) {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, name);
    } else {
      process.env[name] = value;
    }
  }

  rmSync(HOME, { recursive: true, force: true });
});

// Repositories the branch hook and the run must read alike, each made from a
// fresh repository with one commit.
const SETUPS: readonly { readonly name: string; readonly setUp: (root: string) => void }[] = [
  { name: 'nothing set', setUp: () => undefined },
  {
    name: 'a remote added with no HEAD',
    setUp: (root) => {
      runGit(['remote', 'add', 'origin', '/nowhere/origin.git'], root);
    },
  },
  {
    name: 'init.defaultBranch',
    setUp: (root) => {
      runGit(['config', 'init.defaultBranch', 'dev'], root);
    },
  },
  {
    name: 'a remote HEAD',
    setUp: (root) => {
      setRemoteHead(root, 'origin', 'trunk/next');
    },
  },
  {
    name: 'two remote HEADs and init.defaultBranch',
    setUp: (root) => {
      runGit(['config', 'init.defaultBranch', 'Dev'], root);
      setRemoteHead(root, 'origin', 'trunk');
      setRemoteHead(root, 'fork', 'next');
    },
  },
];

for (const { name, setUp } of SETUPS) {
  test(`names the default branches the branch hook names: ${ name }`, (t) => {
    const root = makeRepository(t);

    setUp(root);

    assert.deepEqual(
      getDefaultBranches(root, process.env),
      getHookDefaultBranches({
        repository: root,
        env: getRunnerEnv(),
        deadline: Number.POSITIVE_INFINITY,
      }),
    );
  });
}

test('names main and master with nothing set', (t) => {
  assert.deepEqual(
    getDefaultBranches(makeRepository(t), process.env),
    ['refs/heads/main', 'refs/heads/master'],
  );
});

test('throws on a remote HEAD that points outside its remote', (t) => {
  const root = makeRepository(t);

  runGit(['branch', 'elsewhere'], root);
  runGit(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/heads/elsewhere'], root);

  assert.throws(() => getDefaultBranches(root, process.env), /refs\/remotes\/origin\/HEAD points to/u);
});

test('takes init.defaultBranch only when the branch exists', (t) => {
  const root = makeRepository(t);

  runGit(['branch', '--move', 'master'], root);
  runGit(['config', 'init.defaultBranch', 'dev'], root);

  const missing = getDefaultBranch(readDefaults(root, process.env));

  runGit(['update-ref', 'refs/remotes/origin/dev', 'HEAD'], root);

  const onOrigin = getDefaultBranch(readDefaults(root, process.env));

  runGit(['update-ref', '-d', 'refs/remotes/origin/dev'], root);
  runGit(['branch', 'dev'], root);

  assert.deepEqual(
    [missing, onOrigin, getDefaultBranch(readDefaults(root, process.env))],
    [
      { name: 'master', isOnOrigin: false },
      { name: 'dev', isOnOrigin: true },
      { name: 'dev', isOnOrigin: false },
    ],
  );
});

test('names the default branch from the reads it is given', () => {
  const reads = {
    configured: 'dev',
    refs: [
      { name: 'refs/heads/main', target: '' },
      { name: 'refs/heads/dev', target: '' },
      { name: 'refs/remotes/origin/HEAD', target: 'refs/remotes/origin/trunk' },
      { name: 'refs/remotes/origin/trunk', target: '' },
    ],
  };

  assert.deepEqual(
    [
      getDefaultBranch(reads),
      getDefaultBranch({ ...reads, refs: reads.refs.slice(0, 2) }),
      getDefaultBranch({ ...reads, configured: '', refs: reads.refs.slice(0, 1) }),
      getDefaultBranch({ configured: '', refs: [] }),
    ],
    [
      { name: 'trunk', isOnOrigin: true },
      { name: 'dev', isOnOrigin: false },
      { name: 'main', isOnOrigin: false },
      undefined,
    ],
  );
});

test('tells a default branch by its short name, ignoring case', () => {
  const defaults = ['refs/heads/main', 'refs/heads/Trunk'];

  assert.deepEqual(
    ['MAIN', 'trunk', 'feat/main'].map((branch) => isDefaultBranch(defaults, branch)),
    [true, true, false],
  );
});

// The branch hook's isDefaultBranch in hooks/git/branch/get-default-branches.ts
// takes a full ref where the run's takes a short name; both ignore case.
test('tells a default branch as the branch hook does', () => {
  const defaults = ['refs/heads/main', 'refs/heads/Trunk'];
  const branches = ['MAIN', 'trunk', 'feat/main', 'master'];

  assert.deepEqual(
    branches.map((branch) => isDefaultBranch(defaults, branch)),
    branches.map((branch) => isHookDefaultBranch(defaults, `refs/heads/${ branch }`)),
  );
});

// The environment the run's runner gives git: the caller's without its GIT_*
// variables.
function getRunnerEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
  );
}

// git lists a remote HEAD only when its target exists, which needs a commit.
function makeRepository(t: TestContext): string {
  const root = makeTempRepo(t);

  runGit(['commit', '--allow-empty', '--quiet', '--message', 'first'], root);

  return root;
}
