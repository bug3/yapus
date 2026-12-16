import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runCheck } from '../../../hooks/codex/orchestra/commands/run-check.ts';
import { reserve, settle } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { finishSlice } from '../../../hooks/codex/orchestra/plans/finish-slice.ts';
import { sliceState } from '../../../hooks/codex/orchestra/plans/slice-state.ts';
import { readChange } from '../../../hooks/codex/orchestra/review/read-change.ts';
import { sources } from '../../../hooks/codex/orchestra/roles/sources.ts';
import { runGit } from '../../helpers/run-git.ts';
import { makeLab } from '../fixtures/make-lab.ts';

test('the parent verifies the plan, staged scope, test and fresh review before a local commit',
  (t) => {
    const lab = makeLab(t);
    const cwd = join(lab.root, 'linked');
    const directory = join(lab.root, 'controller');
    const plan = '.yapus/plans/2026-12/cache/plan.md';
    const where = { cwd, directory, env: lab.env };
    const steps = [
      { id: 'S1', files: ['src/words.ts'], needs: [] },
      { id: 'S2', files: ['tests/words.ts'], needs: ['S1'] },
    ];
    const args = [plan, 'S1', 'feat(project): add the first slice'];
    const review = (role: string, verdict: string, tree: string) => {
      const job = reserve(directory, {
        call: role, role, tree, generation: 1, limit: 10, capacity: 2,
        paths: [plan], slice: 'S1',
      });

      const answer = { state: 'completed', generation: 1, verdict } as const;

      assert.equal(settle(directory, job.id, answer), true);
    };

    runGit(['worktree', 'add', '-qb', 'feat/linked', cwd], lab.cwd);
    mkdirSync(join(lab.cwd, dirname(plan)), { recursive: true });
    writeFileSync(join(lab.cwd, plan),
      `# Plan\n\n\`\`\`yapus-slices\n${ JSON.stringify(steps) }\n\`\`\`\n`);
    assert.throws(() => sliceState(where, plan, 'S1'), /GO/);
    review('plan-reviewer', 'GO', sources(lab.cwd, [plan]).tree);
    assert.throws(() => sliceState(where, plan, 'S2'), /dependency/);
    writeFileSync(join(cwd, 'src/words.ts'), 'export const answer = 42;\n');
    runGit(['add', 'src/words.ts'], cwd);
    runCheck(directory, [process.execPath, '--version'], where);
    assert.throws(() => finishSlice(where, args), /APPROVE/);
    review('diff-reviewer', 'APPROVE', readChange(cwd, lab.env).tree);
    assert.throws(() => finishSlice(where, args), /finisher/);
    const step = sliceState(where, plan, 'S1');
    const writer = reserve(directory, {
      role: 'finisher', call: 'writer', tree: 'inputs', generation: 1, limit: 10,
      paths: ['src/words.ts'], slice: 'S1', capacity: 2, planDigest: step.digest,
    });
    const approved = reserve(directory, {
      role: 'diff-reviewer', call: 'review-writer', tree: readChange(cwd, lab.env).tree,
      author: writer.id, slice: 'S1', generation: 1, limit: 10, capacity: 2,
    });

    settle(directory, writer.id, {
      state: 'completed', verdict: 'PROPOSAL', generation: 1, thread: 'author',
    });
    settle(directory, approved.id, {
      state: 'completed', verdict: 'APPROVE', generation: 1, thread: 'independent',
    });

    const commit = finishSlice(where, args);

    assert.equal(commit, runGit(['rev-parse', 'HEAD'], cwd).trim());
    assert.notEqual(commit, runGit(['rev-parse', 'HEAD'], lab.cwd).trim());
    assert.equal(sliceState(where, plan, 'S2').slice.id, 'S2');
    assert.throws(() => finishSlice(where, args), /already/);
  });
