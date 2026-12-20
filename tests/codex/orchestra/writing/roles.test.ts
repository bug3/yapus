import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { reserve, settle } from '../../../../hooks/codex/orchestra/jobs/ledger.ts';
import {
  FOLDER_LINES,
  prepareTask,
  validateReturn,
} from '../../../../hooks/codex/orchestra/roles/prepare-task.ts';
import type { Invocation } from '../../../../hooks/codex/orchestra/register.ts';
import { sources } from '../../../../hooks/codex/orchestra/roles/sources.ts';
import { SOURCE } from '../../../../hooks/codex/package/resolve-plugins.ts';
import { runGit } from '../../../helpers/run-git.ts';
import { type Lab, makeLab } from '../../fixtures/make-lab.ts';

const PLAN = '.yapus/plans/2026-12/cache/plan.md';

function definition(role: string): string[] {
  return readFileSync(join(SOURCE, 'plugins/orchestra/agents', `${ role }.md`), 'utf8')
    .split('\n');
}

function request(lab: Lab, args: Invocation['args']): Invocation {
  return {
    env: lab.env, plugin: SOURCE, initial: lab.cwd, runtime: lab.root,
    session: 'root', profile: lab.codex, call: 'call', name: 'start',
    model: 'current', effort: 'medium', mode: 'workspace-write', args,
  };
}

test('matches each excluded pattern to one line of its current definition', () => {
  for (const [role, { excluded }] of Object.entries(FOLDER_LINES)) {
    const lines = definition(role);

    for (const pattern of excluded) {
      assert.equal(lines.filter((line) => pattern.test(line)).length, 1,
        `${ role } ${ pattern.source }`);
    }
  }
});

test('briefs a builder in its folder to commit in place of committing nothing', (t) => {
  const lab = makeLab(t);
  const task = prepareTask(request(lab, {
    role: 'builder', paths: ['src/words.ts'], criteria: 'Return initials',
  }));
  const { writing } = task;
  const kept = definition('builder').filter((line) => line.startsWith('- '))
    .filter((line) => !FOLDER_LINES.builder.excluded.some((pattern) => pattern.test(line)));

  assert.ok(writing !== undefined);
  assert.equal(writing.fallback, 'proposal');
  assert.equal(writing.input, task.input);
  assert.match(writing.instructions, /Work only in the current folder\./);
  assert.doesNotMatch(writing.instructions, /Use no tools|Commit nothing|apply_patch/);
  assert.ok(kept.length > 0 && kept.every((line) => writing.instructions.includes(line)));
  assert.ok(writing.instructions.includes(FOLDER_LINES.builder.added[0]));
  assert.match(writing.instructions, /Carries out decided work/);
  assert.match(writing.instructions, /Open with DONE, PARTIAL, QUESTIONS or BLOCKED\./);
  assert.match(task.instructions, /Use no tools and make no changes/);
});

test('briefs a finisher in its folder to commit the slice and return its detail file', (t) => {
  const lab = makeLab(t);
  const steps = [{ id: 'S1', files: ['src/words.ts'], needs: [] }];
  const directory = join(lab.root, 'orchestra');
  const linked = join(lab.root, 'linked');

  runGit(['worktree', 'add', '-q', linked], lab.cwd);
  mkdirSync(join(lab.cwd, dirname(PLAN)), { recursive: true });
  writeFileSync(join(lab.cwd, PLAN),
    `# Plan\n\n\`\`\`yapus-slices\n${ JSON.stringify(steps) }\n\`\`\`\n`);
  settle(directory, reserve(directory, {
    role: 'plan-reviewer', call: 'plan', tree: sources(lab.cwd, [PLAN]).tree, paths: [PLAN],
    generation: 1, limit: 10, capacity: 2,
  }).id, { state: 'completed', generation: 1, verdict: 'GO' });

  const task = prepareTask({ ...request(lab, {
    role: 'finisher', paths: ['src/words.ts'], plan: PLAN, slice: 'S1', criteria: 'Return 42',
  }), initial: linked });
  const { writing } = task;
  const lines = definition('finisher').filter((line) => line.startsWith('- '));
  const { excluded, added } = FOLDER_LINES.finisher;
  const isExcluded = (line: string) => excluded.some((pattern) => pattern.test(line));

  assert.ok(writing !== undefined);
  assert.equal(writing.fallback, 'proposal');
  assert.deepEqual(JSON.parse(writing.input), {
    criteria: 'Return 42', sources: task.change.text, plan: join(lab.cwd, PLAN), slice: 'S1',
  });
  assert.equal(lines.filter(isExcluded).length, excluded.length);
  assert.ok(lines.filter((line) => !isExcluded(line))
    .every((line) => writing.instructions.includes(line)));
  assert.ok(lines.filter(isExcluded).every((line) => !writing.instructions.includes(line)));
  assert.ok(added.every((line) => writing.instructions.includes(line)));
  assert.match(writing.instructions, /Work only in the current folder\./);
  assert.doesNotMatch(writing.instructions, /Use no tools|diff-reviewer|apply_patch/);
  assert.match(writing.instructions, /written into the return and not to a file/);
  assert.match(writing.instructions, /Open with DONE, PARTIAL, QUESTIONS or BLOCKED\./);
  assert.match(task.instructions, /Return one apply_patch for named paths only\./);
});

test('briefs a runner with its whole definition and fails it back to the parent check', (t) => {
  const lab = makeLab(t);
  const task = prepareTask(request(lab, {
    role: 'runner', command: 'npm test', criteria: 'Run npm test and report the result',
  }));
  const { writing } = task;
  const text = definition('runner').join('\n');
  const content = text.slice(text.indexOf('\n---\n') + 5).trim();

  assert.ok(writing !== undefined);
  assert.equal(writing.fallback, 'parent-check');
  assert.ok(writing.instructions.includes(content));
  assert.match(writing.instructions, /Work only in the current folder\./);
  assert.deepEqual(task.change.paths, []);
  assert.deepEqual(JSON.parse(writing.input), {
    criteria: 'Run npm test and report the result', sources: '[]', command: 'npm test',
  });
});

test('gives no folder brief to a worker that only reads', (t) => {
  const lab = makeLab(t);
  const task = prepareTask(request(lab, {
    role: 'reader', paths: ['src/words.ts'], criteria: 'Identify the export',
  }));

  assert.equal(task.writing, undefined);
});

test('reads the status word a return opens with', () => {
  for (const word of ['DONE', 'PARTIAL', 'QUESTIONS', 'BLOCKED']) {
    assert.equal(validateReturn(`${ word }\n## \`npm test\`\nexit: 0`), word);
    assert.equal(validateReturn(word), word);
  }

  assert.equal(validateReturn('Done\nexit: 0'), '');
  assert.equal(validateReturn('DONE.\n'), '');
  assert.equal(validateReturn('note\nDONE'), '');
});
