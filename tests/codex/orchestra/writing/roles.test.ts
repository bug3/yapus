import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { reserve, settle } from '../../../../hooks/codex/orchestra/jobs/ledger.ts';
import {
  prepareTask,
  validateReturn,
} from '../../../../hooks/codex/orchestra/roles/prepare-task.ts';
import type { Invocation } from '../../../../hooks/codex/orchestra/register.ts';
import { sources } from '../../../../hooks/codex/orchestra/roles/sources.ts';
import { SOURCE } from '../../../../hooks/codex/package/resolve-plugins.ts';
import { writeRecord } from '../../../../hooks/shared/files/write-record.ts';
import { runGit } from '../../../helpers/run-git.ts';
import { type Lab, makeLab } from '../../fixtures/make-lab.ts';

const PLAN = '.yapus/plans/2026-12/cache/plan.md';
const FOLDER = 'hooks/codex/orchestra/roles/folder';

function folderBrief(role: string): string {
  return readFileSync(join(SOURCE, FOLDER, `${ role }.md`), 'utf8').trim();
}

function request(lab: Lab, args: Invocation['args']): Invocation {
  return {
    env: lab.env, plugin: SOURCE, initial: lab.cwd, runtime: lab.root,
    session: 'root', profile: lab.codex, call: 'call', name: 'start',
    model: 'current', effort: 'medium', mode: 'workspace-write', args,
  };
}

test('briefs a builder in its folder to commit in place of committing nothing', (t) => {
  const lab = makeLab(t);
  const task = prepareTask(request(lab, {
    role: 'builder', paths: ['src/words.ts'], criteria: 'Return initials',
  }));
  const { writing } = task;

  assert.ok(writing !== undefined);
  assert.equal(writing.fallback, 'proposal');
  assert.equal(writing.input, task.input);
  assert.match(writing.instructions, /Work only in the current folder\./);
  assert.doesNotMatch(writing.instructions, /Use no tools|Commit nothing|apply_patch/);
  assert.ok(writing.instructions.includes(folderBrief('builder')));
  assert.match(writing.instructions, /^- Commit in this folder once the oracle passes, /m);
  assert.match(writing.instructions, /Open with DONE, PARTIAL, QUESTIONS or BLOCKED\./);
  assert.match(task.instructions, /Use no tools and make no changes/);
  assert.match(task.instructions, /Write the smallest patch that meets the criteria/);
  assert.match(task.instructions, /put QUESTIONS alone on the first line instead, /);
  assert.doesNotMatch(task.instructions, /Runs the oracle/);
});

test('gives a builder that commits in its folder the rule of the commit subject', (t) => {
  const lab = makeLab(t);
  const catalog = join(lab.cwd, '.claude/yapus/ordo/scopes.json');
  const stamp = { format: 1, epoch: 'started', turn: 'new', initial: lab.cwd };
  const start = request(lab, {
    role: 'builder', paths: ['src/words.ts'], criteria: 'Return initials',
  });

  mkdirSync(dirname(catalog), { recursive: true });
  writeFileSync(catalog, '["words"]');
  assert.doesNotMatch(prepareTask(start).writing?.instructions ?? '', /Commit subject:/);
  writeRecord(join(lab.root, 'orchestra/active.json'), stamp);
  writeRecord(join(lab.root, 'ordo/active.json'), stamp);
  const task = prepareTask(start);

  assert.match(task.writing?.instructions ?? '', /^Commit subject: .* Scopes: words; a new /m);
  assert.doesNotMatch(task.instructions, /Commit subject:/);
});

test('gives a plan-writer the rule of the commit subject', (t) => {
  const lab = makeLab(t);
  const catalog = join(lab.cwd, '.claude/yapus/ordo/scopes.json');
  const stamp = { format: 1, epoch: 'started', turn: 'new', initial: lab.cwd };

  mkdirSync(dirname(catalog), { recursive: true });
  writeFileSync(catalog, '["words"]');
  writeRecord(join(lab.root, 'orchestra/active.json'), stamp);
  writeRecord(join(lab.root, 'ordo/active.json'), stamp);
  const task = prepareTask(request(lab, {
    role: 'plan-writer', paths: [PLAN], criteria: 'Plan the initials function',
  }));

  assert.match(task.instructions, /^Commit subject: .* Scopes: words; a new /m);
});

test('briefs a finisher in its folder to commit the slice once its oracle passes', (t) => {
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

  assert.ok(writing !== undefined);
  assert.equal(writing.fallback, 'proposal');
  assert.deepEqual(JSON.parse(writing.input), {
    criteria: 'Return 42', sources: task.change.text, plan: join(lab.cwd, PLAN), slice: 'S1',
  });
  assert.ok(writing.instructions.includes(folderBrief('finisher')));
  assert.match(writing.instructions, /^- Once the oracle passes, commit the slice's files alone, /m);
  assert.match(writing.instructions, /Work only in the current folder\./);
  assert.doesNotMatch(writing.instructions, /Use no tools|diff-reviewer|apply_patch/);
  assert.match(writing.instructions, /Open with DONE, PARTIAL, QUESTIONS or BLOCKED\./);
  assert.match(task.instructions, /Return one apply_patch for named paths only\./);
});

test('briefs a runner with its whole folder file and fails it back to the parent check', (t) => {
  const lab = makeLab(t);
  const task = prepareTask(request(lab, {
    role: 'runner', command: 'npm test', criteria: 'Run npm test and report the result',
  }));
  const { writing } = task;

  assert.ok(writing !== undefined);
  assert.equal(writing.fallback, 'parent-check');
  assert.ok(writing.instructions.includes(folderBrief('runner')));
  assert.match(writing.instructions, /`exit_code` in the result of `exec_command`/);
  assert.match(writing.instructions, /Work only in the current folder\./);
  assert.deepEqual(task.change.paths, []);
  assert.deepEqual(JSON.parse(writing.input), {
    criteria: 'Run npm test and report the result', sources: '[]', command: 'npm test',
  });
});

for (const role of ['builder', 'finisher', 'runner']) {
  test(`names no tool, agent or notes file of Claude in the folder brief of ${ role }`, () => {
    const brief = folderBrief(role);

    assert.doesNotMatch(brief, /\bBash\b|\b(?:Read|Edit|Write|Grep|Glob|Agent) (?:tool|call)/);
    assert.doesNotMatch(brief, /orchestra:|notes\.md|detail file/);
  });
}

test('refuses a worker whose folder file is missing', (t) => {
  const lab = makeLab(t);
  const plugin = join(lab.root, 'plugin');
  const agents = 'plugins/orchestra/agents/builder.md';
  const file = join(plugin, FOLDER, 'builder.md');
  const task = { ...request(lab, {
    role: 'builder', paths: ['src/words.ts'], criteria: 'Return initials',
  }), plugin };

  cpSync(join(SOURCE, agents), join(plugin, agents));
  cpSync(join(SOURCE, FOLDER), join(plugin, FOLDER), { recursive: true });
  assert.equal(prepareTask(task).writing?.fallback, 'proposal');
  rmSync(file);
  assert.throws(() => prepareTask(task), { code: 'ENOENT', path: file });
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
