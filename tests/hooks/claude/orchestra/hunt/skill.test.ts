import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  getBugHuntLine,
} from '../../../../../hooks/claude/orchestra/hunt/count/get-bug-hunt-line.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../helpers/run-git.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..', '..');
const SKILL = join(ROOT, 'plugins', 'orchestra', 'skills', 'bug-hunt', 'SKILL.md');
const SESSION_ID = 's1';
const BRANCH = 'feature';
// Over the most lines a change holds with no bug hunt, so the line launches.
const LAUNCH_LINES = 334;

test('names in the bug-hunt description the bug-hunters the launch line launches', (t) => {
  const description = /^description: (.*)$/mu.exec(readFileSync(SKILL, 'utf8'))?.[1] ?? '';
  const projectRoot = makeTempRepo(t);
  const dataDir = makeTempDir(t);

  runGit(['symbolic-ref', 'HEAD', 'refs/heads/main'], projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'first'], projectRoot);
  runGit(['checkout', '--quiet', '-b', BRANCH], projectRoot);
  writeFileSync(join(projectRoot, 'a.ts'), 'line\n'.repeat(LAUNCH_LINES));
  runGit(['add', 'a.ts'], projectRoot);
  runGit(['commit', '--quiet', '--message', 'change'], projectRoot);
  mkdirSync(join(dataDir, 'sessions', SESSION_ID, 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', SESSION_ID, 'orchestra', 'bug-hunt'), 'on');

  const line = getBugHuntLine({
    dataDir,
    sessionId: SESSION_ID,
    projectRoot,
    tip: BRANCH,
    base: undefined,
    env: process.env,
  });
  const hunters = /\b(\w+) Opus agents?\b/u.exec(description)?.[1];

  assert.ok(line.kind === 'line');
  assert.notEqual(hunters, undefined);
  assert.equal(hunters, /^bug hunt: launch (\w+) orchestra:bug-hunter /u.exec(line.text)?.[1]);
});
