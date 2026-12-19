import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { limits } from '../../../hooks/shared/orchestra/limits.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../helpers/make-temp-repo.ts';
import { runGit } from '../../helpers/run-git.ts';

const SESSION_ID = 's1';
const BRANCH = 'feature';
// A limit no Claude Code caller writes as a number of its own, set before the
// callers load: a caller that kept its own copy would show the copy.
const RETURN_CHARACTERS = 12001;
const HUNT_LINES = 334;
const REVIEW_ALLOWANCE = 4;

Object.assign(limits, {
  returnCharacters: RETURN_CHARACTERS,
  huntLines: HUNT_LINES,
  reviewAllowance: REVIEW_ALLOWANCE,
});

const { getContext } = await import('../../../hooks/claude/orchestra/contract/get-context.ts');
const { getBugHuntLine } = await import(
  '../../../hooks/claude/orchestra/hunt/count/get-bug-hunt-line.ts',
);
const { MAX_JUDGE_LAUNCHES } = await import(
  '../../../hooks/claude/shared/gates/launch/admit-launch.ts',
);

test("fills Claude's return contract with the shared return limit", (t) => {
  const contract = join(makeTempDir(t), 'contract.md');

  writeFileSync(contract, 'at most {return-cap} characters');

  assert.match(JSON.stringify(getContext(contract)), /at most 12001 characters/u);
});

test("counts Claude's bug hunt lines against the shared hunt limit", (t) => {
  const projectRoot = makeTempRepo(t);
  const dataDir = makeTempDir(t);

  runGit(['symbolic-ref', 'HEAD', 'refs/heads/main'], projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'first'], projectRoot);
  runGit(['checkout', '--quiet', '-b', BRANCH], projectRoot);
  mkdirSync(join(projectRoot, 'tests'));
  writeFileSync(join(projectRoot, 'a.ts'), 'line\n'.repeat(HUNT_LINES));
  writeFileSync(join(projectRoot, 'tests', 'a.test.ts'), 'line\n'.repeat(400));
  runGit(['add', '--all'], projectRoot);
  runGit(['commit', '--quiet', '--message', 'change'], projectRoot);
  mkdirSync(join(dataDir, 'sessions', SESSION_ID, 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'sessions', SESSION_ID, 'orchestra', 'bug-hunt'), 'on');

  const line = getBugHuntLine({
    dataDir, sessionId: SESSION_ID, projectRoot, tip: BRANCH, base: undefined, env: process.env,
  });

  assert.deepEqual(line, {
    kind: 'line', text: 'bug hunt: none, 334 changed non-test code lines, at most 334',
  });
});

test("gives Claude's judge launches the shared review allowance", () => {
  assert.equal(MAX_JUDGE_LAUNCHES, REVIEW_ALLOWANCE);
});
