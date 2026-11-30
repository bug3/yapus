import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  findRunDirectory,
} from '../../../../../../../hooks/claude/delegator/afk/command/words/find-run-directory.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';

const OLDER = '30T11-23-04Z_s1';
const NEWER = '01T08-00-00Z_s2';
const NEWEST_IN_OLDER_MONTH = '30T23-59-59Z_s3';

test('takes the newest run directory with no name, across months', (t) => {
  const projectRoot = makeRuns(t);

  assert.deepEqual(findRunDirectory(projectRoot, undefined), {
    kind: 'found',
    runDirectory: join(projectRoot, '.yapus', 'afk', '2026-12', NEWER),
    name: NEWER,
  });
});

test('takes the run directory the name gives', (t) => {
  const projectRoot = makeRuns(t);

  assert.deepEqual(findRunDirectory(projectRoot, OLDER), {
    kind: 'found',
    runDirectory: join(projectRoot, '.yapus', 'afk', '2026-11', OLDER),
    name: OLDER,
  });
});

test('refuses a name no run directory has, naming those that exist, newest first', (t) => {
  const projectRoot = makeRuns(t);

  assert.deepEqual(findRunDirectory(projectRoot, 'other'), {
    kind: 'failure',
    detail: 'no run directory is named other; the runs of this project, newest first: '
      + `${ NEWER }, ${ NEWEST_IN_OLDER_MONTH }, ${ OLDER }`,
  });
});

test('counts no file, no link and no directory of another form as a run', (t) => {
  const projectRoot = makeRuns(t);
  const month = join(projectRoot, '.yapus', 'afk', '2026-12');
  const elsewhere = makeTempDir(t);

  writeFileSync(join(month, '02T00-00-00Z_file'), '');
  mkdirSync(join(month, 'notes'));
  mkdirSync(join(projectRoot, '.yapus', 'afk', 'drafts', '03T00-00-00Z_s4'), { recursive: true });
  symlinkSync(elsewhere, join(month, '04T00-00-00Z_link'));

  assert.deepEqual(
    [
      findRunDirectory(projectRoot, undefined),
      findRunDirectory(projectRoot, '04T00-00-00Z_link').kind,
      findRunDirectory(projectRoot, 'notes').kind,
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

  assert.deepEqual(findRunDirectory(projectRoot, undefined), {
    kind: 'failure',
    detail: `no run directory under ${ join(projectRoot, '.yapus', 'afk') }; this project has `
      + 'no /afk run to undo',
  });
});

// A project with three run directories over two months and the ignore file.
function makeRuns(t: TestContext): string {
  const projectRoot = makeTempDir(t);
  const afk = join(projectRoot, '.yapus', 'afk');

  mkdirSync(join(afk, '2026-11', OLDER), { recursive: true });
  mkdirSync(join(afk, '2026-11', NEWEST_IN_OLDER_MONTH));
  mkdirSync(join(afk, '2026-12', NEWER), { recursive: true });
  writeFileSync(join(afk, '.gitignore'), '*\n');

  return projectRoot;
}
