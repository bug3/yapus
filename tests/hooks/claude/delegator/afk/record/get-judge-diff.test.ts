import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getJudgeDiff,
  getRestoreTreeRef,
} from '../../../../../../hooks/claude/delegator/afk/record/get-judge-diff.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { makeAfkRun } from '../helpers/make-afk-run.ts';

test('names the restore point ref of the run', () => {
  assert.equal(
    getRestoreTreeRef('2026-11-30T12-00-00Z'),
    'refs/yapus/afk/2026-11-30T12-00-00Z/working-tree',
  );
});

test('gives the diff of the globbed paths from the restore point, untracked files in', (t) => {
  const { projectRoot, state } = makeAfkRun(t, {
    files: [
      { path: 'docs/guide.md', text: 'old\n' },
      { path: 'src/main.ts', text: 'old\n' },
    ],
  });

  runGit(['update-ref', getRestoreTreeRef(state.runId), 'HEAD'], projectRoot);
  writeFileSync(join(projectRoot, 'docs', 'guide.md'), 'new\n');
  mkdirSync(join(projectRoot, 'docs', 'deep'));
  writeFileSync(join(projectRoot, 'docs', 'deep', 'added.md'), 'added\n');
  writeFileSync(join(projectRoot, 'src', 'main.ts'), 'new\n');
  const diff = getJudgeDiff(projectRoot, state.runId, ['docs/**/*.md']);

  assert.match(diff, /^diff --git a\/docs\/deep\/added\.md b\/docs\/deep\/added\.md$/mu);
  assert.match(diff, /^diff --git a\/docs\/guide\.md b\/docs\/guide\.md$/mu);
  assert.match(diff, /^\+new$/mu);
  assert.doesNotMatch(diff, /src\/main\.ts/u);
  assert.equal(getJudgeDiff(projectRoot, state.runId, ['docs/**/*.md']), diff);
  assert.equal(getJudgeDiff(projectRoot, state.runId, ['missing/**']), '');
});

test('globs from the project root in a subdirectory of the repository', (t) => {
  const { projectRoot: repository, state } = makeAfkRun(t, {
    files: [
      { path: 'app/docs/guide.md', text: 'old\n' },
      { path: 'docs/guide.md', text: 'old\n' },
    ],
  });
  const projectRoot = join(repository, 'app');

  runGit(['update-ref', getRestoreTreeRef(state.runId), 'HEAD'], repository);
  writeFileSync(join(projectRoot, 'docs', 'guide.md'), 'new\n');
  writeFileSync(join(repository, 'docs', 'guide.md'), 'new\n');
  const diff = getJudgeDiff(projectRoot, state.runId, ['docs/**/*.md']);

  assert.match(diff, /^diff --git a\/app\/docs\/guide\.md b\/app\/docs\/guide\.md$/mu);
  assert.doesNotMatch(diff, /^diff --git a\/docs\//mu);
});

test('throws with git\'s line when the run has no restore point', (t) => {
  const { projectRoot, state } = makeAfkRun(t);
  const ref = getRestoreTreeRef(state.runId);

  assert.throws(
    () => getJudgeDiff(projectRoot, state.runId, ['docs']),
    (error: unknown) => error instanceof Error
      && error.message.startsWith(`git diff in ${ projectRoot }: fatal: `)
      && error.message.includes(`'${ ref }'`),
  );
});
