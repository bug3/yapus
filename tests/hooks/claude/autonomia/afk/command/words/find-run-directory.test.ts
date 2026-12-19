import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  findRunDirectory,
} from '../../../../../../../hooks/claude/autonomia/afk/command/words/find-run-directory.ts';
import {
  addRunToIndex,
} from '../../../../../../../hooks/claude/shared/afk/run-index/read-run-index.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';

const OLDER = 's1/30T11-23-04Z';
const NEWER = 's2/01T08-00-00Z';
const NEWEST_IN_OLDER_MONTH = 's3/30T23-59-59Z';
const PLANTED = 'planted/31T00-00-00Z';

interface Runs {
  readonly dataDir: string;
  readonly projectRoot: string;
}

test('takes the newest run directory with no name, across months', (t) => {
  const { dataDir, projectRoot } = makeRuns(t);

  assert.deepEqual(findRunDirectory(dataDir, projectRoot, undefined), {
    kind: 'found',
    runDirectory: join(projectRoot, '.yapus', 'afk', 'claude', '2026-12', NEWER),
    name: NEWER,
  });
});

test('takes the run directory the name gives', (t) => {
  const { dataDir, projectRoot } = makeRuns(t);

  assert.deepEqual(findRunDirectory(dataDir, projectRoot, OLDER), {
    kind: 'found',
    runDirectory: join(projectRoot, '.yapus', 'afk', 'claude', '2026-11', OLDER),
    name: OLDER,
  });
});

test('refuses a name no run directory has, naming those that exist, newest first', (t) => {
  const { dataDir, projectRoot } = makeRuns(t);

  assert.deepEqual(findRunDirectory(dataDir, projectRoot, 'other'), {
    kind: 'failure',
    detail: 'no run directory is named other; the runs of this project, newest first: '
      + `${ NEWER }, ${ NEWEST_IN_OLDER_MONTH }, ${ OLDER }`,
  });
});

test('takes and lists only runs of the index, past a newer planted directory', (t) => {
  const { dataDir, projectRoot } = makeRuns(t);

  mkdirSync(join(projectRoot, '.yapus', 'afk', 'claude', '2026-12', PLANTED), { recursive: true });

  assert.deepEqual(
    [
      findRunDirectory(dataDir, projectRoot, undefined),
      findRunDirectory(dataDir, projectRoot, 'other'),
    ],
    [
      {
        kind: 'found',
        runDirectory: join(projectRoot, '.yapus', 'afk', 'claude', '2026-12', NEWER),
        name: NEWER,
      },
      {
        kind: 'failure',
        detail: 'no run directory is named other; the runs of this project, newest first: '
          + `${ NEWER }, ${ NEWEST_IN_OLDER_MONTH }, ${ OLDER }`,
      },
    ],
  );
});

test('refuses a run directory the index does not name with the undo\'s refusal', (t) => {
  const { dataDir, projectRoot } = makeRuns(t);

  mkdirSync(join(projectRoot, '.yapus', 'afk', 'claude', '2026-12', PLANTED), { recursive: true });

  assert.deepEqual(findRunDirectory(dataDir, projectRoot, PLANTED), {
    kind: 'failure',
    detail: `no run state of this machine names the run ${ PLANTED }; only a run started here `
      + 'can be undone',
  });
});

test('refuses the newest directory of a project with no run of the index', (t) => {
  const { projectRoot } = makeRuns(t);

  assert.deepEqual(findRunDirectory(makeTempDir(t), projectRoot, undefined), {
    kind: 'failure',
    detail: `no run state of this machine names the run ${ NEWER }; only a run started here `
      + 'can be undone',
  });
});

test('refuses a name no directory has in a project with no run of the index', (t) => {
  const { projectRoot } = makeRuns(t);

  assert.deepEqual(findRunDirectory(makeTempDir(t), projectRoot, 'other'), {
    kind: 'failure',
    detail: 'no run state of this machine names the run other; only a run started here '
      + 'can be undone',
  });
});

test('counts no file, no link and no directory of another form as a run', (t) => {
  const { dataDir, projectRoot } = makeRuns(t);
  const month = join(projectRoot, '.yapus', 'afk', 'claude', '2026-12');
  const elsewhere = makeTempDir(t);

  writeFileSync(join(month, 's2', '02T00-00-00Z'), '');
  mkdirSync(join(month, 's2', 'notes'));
  mkdirSync(join(projectRoot, '.yapus', 'afk', 'claude', 'drafts', 's4', '03T00-00-00Z'), {
    recursive: true,
  });
  mkdirSync(join(month, 'link'));
  symlinkSync(elsewhere, join(month, 'link', '04T00-00-00Z'));
  addRunToIndex(dataDir, { runDirectory: elsewhere, runId: '2026-12-04T00-00-00Z' });

  assert.deepEqual(
    [
      findRunDirectory(dataDir, projectRoot, undefined),
      findRunDirectory(dataDir, projectRoot, 'link/04T00-00-00Z').kind,
      findRunDirectory(dataDir, projectRoot, 's2/notes').kind,
    ],
    [
      { kind: 'found', runDirectory: join(month, NEWER), name: NEWER },
      'failure',
      'failure',
    ],
  );
});

test('refuses a project with no run directory', (t) => {
  const projectRoot = makeTempDir(t);

  assert.deepEqual(findRunDirectory(makeTempDir(t), projectRoot, undefined), {
    kind: 'failure',
    detail: `no run directory under ${ join(projectRoot, '.yapus', 'afk') }; this project has `
      + 'no /afk run to undo',
  });
});

// A project with three run directories over two months, each in the run
// index of the data dir, and the ignore file.
function makeRuns(t: TestContext): Runs {
  const projectRoot = makeTempDir(t);
  const dataDir = makeTempDir(t);
  const afk = join(projectRoot, '.yapus', 'afk');
  const runs = [
    { month: '2026-11', name: OLDER, runId: '2026-11-30T11-23-04Z' },
    { month: '2026-11', name: NEWEST_IN_OLDER_MONTH, runId: '2026-11-30T23-59-59Z' },
    { month: '2026-12', name: NEWER, runId: '2026-12-01T08-00-00Z' },
  ];

  for (const { month, name, runId } of runs) {
    mkdirSync(join(afk, 'claude', month, name), { recursive: true });
    addRunToIndex(dataDir, { runDirectory: join(afk, 'claude', month, name), runId });
  }

  writeFileSync(join(afk, '.gitignore'), '*\n');

  return { dataDir, projectRoot };
}
