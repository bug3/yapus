import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import type { Invocation } from '../../../hooks/codex/orchestra/register.ts';
import { prepareTask } from '../../../hooks/codex/orchestra/roles/prepare-task.ts';
import { shouldShorten } from '../../../hooks/codex/orchestra/worker/should-shorten.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import type { Fields } from '../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { RULE } from '../fixtures/install-probe.ts';
import { readChange } from '../../../hooks/codex/orchestra/review/read-change.ts';
import { runGit as readGit } from '../../../hooks/shared/git/run-git.ts';
import { runGit } from '../../helpers/run-git.ts';
import { BEFORE, type Lab, makeLab } from '../fixtures/make-lab.ts';

const LIMIT = 128 * 1024;
const PLAN = '.yapus/plans/2026-12/cache/plan.md';
const LONG = 'a'.repeat(12001);
const ADDED = 'src/large.txt';
const ORIGINAL = `diff --git a/${ ADDED } b/${ ADDED }\n`;
const LABELS = `--- /dev/null\n+++ b/${ ADDED }\n`;
const SHORT = `diff new ${ ADDED }\n`;
const SAVED = Buffer.byteLength(ORIGINAL + LABELS) - Buffer.byteLength(SHORT);

function git(lab: Lab, args: readonly string[]): string {
  const read = readGit(args, lab.cwd, lab.env);

  assert.equal(read.status, 0);

  return read.stdout;
}

function fingerprint(lab: Lab, raw: string): string {
  return createHash('sha256').update(git(lab, ['rev-parse', 'HEAD'])).update(raw)
    .update(git(lab, ['ls-files', '--stage', '-z']))
    .update(git(lab, ['status', '--porcelain=v2', '-z', '--no-renames', '--untracked-files=all',
      '--ignore-submodules=dirty'])).digest('hex');
}

function task(lab: Lab, initial: string, args: Fields): Invocation {
  return {
    env: lab.env, plugin: SOURCE, initial, runtime: lab.root,
    session: 'root', profile: lab.codex, call: 'example', name: 'start',
    model: 'current', effort: 'medium', mode: 'read-only', args,
  };
}

// A linked worktree of the lab, with a one-slice plan in the main checkout alone.
function linked(lab: Lab): string {
  const worktree = join(lab.root, 'linked');
  const plan = join(lab.cwd, PLAN);
  const steps = [{ id: 'S1', files: ['src/words.ts'], needs: [] }];

  runGit(['worktree', 'add', '-q', worktree], lab.cwd);
  mkdirSync(dirname(plan), { recursive: true });
  writeFileSync(plan, `# Primary\n\n\`\`\`yapus-slices\n${ JSON.stringify(steps) }\n\`\`\`\n`);

  return worktree;
}

// A plugin root that holds the definition of role alone, its headings taken out.
function withoutHeadings(lab: Lab, role: string): string {
  const root = join(lab.root, 'plugin');
  const path = join('plugins/orchestra/agents', `${ role }.md`);

  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path),
    readFileSync(join(SOURCE, path), 'utf8').replaceAll(/^## .*\n/gm, ''));

  return root;
}

function touch(file: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '{}\n');
}

function patch(lab: Lab): string {
  return git(lab, ['diff', '--no-ext-diff', '--no-textconv', '--no-color',
    '--find-renames', '--unified=3', 'HEAD', '--']);
}

for (const [setting, width, start] of [
  ['diff.ignoreSubmodules', 10, 9], ['submodule.lib.ignore', 5000, 38],
] as const) {
  test(`keeps the staged gitlink when ${ setting } hides it`, (t) => {
    const lab = makeLab(t);
    const { cwd, env } = lab;
    const base = runGit(['rev-parse', 'HEAD'], cwd).trim();
    const file = join(cwd, 'src/words.ts');
    const context = `${ 'x'.repeat(width) }\n`.repeat(40);

    mkdirSync(join(cwd, 'dep'));
    writeFileSync(file, context);
    writeFileSync(join(cwd, '.gitmodules'), '[submodule "lib"]\npath = dep\nurl = ./dep\n');
    runGit(['add', '.gitmodules', 'src'], cwd);
    runGit(['update-index', '--add', '--cacheinfo', `160000,${ base },dep`], cwd);
    runGit(['commit', '-qm', 'test(project): add a gitlink'], cwd);
    const next = runGit(['rev-parse', 'HEAD'], cwd).trim();

    runGit(['update-index', '--cacheinfo', `160000,${ next },dep`], cwd);
    writeFileSync(file, `${ context }changed\n`);
    const visible = readChange(cwd, env);

    runGit(['config', setting, 'all'], cwd);
    runGit(['config', 'diff.submodule', 'log'], cwd);
    const reviewed = readChange(cwd, env);

    assert.deepEqual(reviewed.paths, ['dep', 'src/words.ts']);
    assert.ok(reviewed.text.includes(`-Subproject commit ${ base }\n`));
    assert.ok(reviewed.text.includes(`+Subproject commit ${ next }\n`));
    assert.ok(reviewed.text.includes(`@@ -${ String(start) },`));
    assert.equal(reviewed.tree, fingerprint(lab, reviewed.text));
    assert.deepEqual(reviewed, visible);
    runGit(['update-index', '--cacheinfo', `160000,${ base },dep`], cwd);
    assert.notEqual(readChange(cwd, env).tree, reviewed.tree);
    writeFileSync(join(cwd, 'dep/local'), 'unreviewed\n');
    assert.throws(() => readChange(cwd, env), /submodule/i);
  });
}

function addModule(cwd: string): string {
  runGit(['clone', '-q', '--no-local', '.', 'dep'], cwd);
  writeFileSync(join(cwd, '.gitmodules'), '[submodule "lib"]\npath = dep\nurl = ./dep\n');
  runGit(['add', '.gitmodules', 'dep'], cwd);
  runGit(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    'commit', '-qm', 'test(project): add a submodule'], cwd);

  return join(cwd, 'dep');
}

for (const file of ['src/words.ts', 'untracked']) {
  test(`refuses incomplete review with a dirty submodule path ${ file }`, (t) => {
    const { cwd, env } = makeLab(t);
    const child = addModule(cwd);
    const nested = addModule(child);

    runGit(['add', 'dep'], cwd);
    runGit(['config', 'diff.ignoreSubmodules', 'all'], cwd);
    runGit(['config', 'submodule.lib.ignore', 'all'], child);
    runGit(['config', 'status.showUntrackedFiles', 'no'], nested);
    writeFileSync(join(cwd, 'src/words.ts'), 'ordinary\n');
    const clean = readChange(cwd, env);
    const commit = runGit(['rev-parse', 'HEAD'], child).trim();

    assert.ok(clean.paths.includes('dep'));
    assert.ok(clean.text.includes(`+Subproject commit ${ commit }\n`));
    writeFileSync(join(nested, file), 'nested\n');
    assert.throws(() => readChange(cwd, env), /submodule/i);
    runGit(['update-index', '--assume-unchanged', 'src/words.ts'], nested);
    assert.throws(() => readChange(cwd, env), /submodule/i);
  });
}

test('checks a populated gitlink removed from the index without module metadata', (t) => {
  const { cwd, env, root } = makeLab(t);

  runGit(['clone', '-q', '--no-local', '.', 'dep'], cwd);
  runGit(['add', 'dep'], cwd);
  runGit(['commit', '-qm', 'test(project): add a gitlink'], cwd);
  const id = runGit(['rev-parse', 'HEAD:dep'], cwd).trim();
  const dep = join(cwd, 'dep');
  const parked = join(root, 'parked');

  const staged = runGit(['rev-parse', 'HEAD'], cwd).trim();

  runGit(['switch', '--orphan', 'empty'], dep);
  writeFileSync(join(cwd, 'src/words.ts'), 'mixed\n');
  assert.throws(() => readChange(cwd, env), /HEAD/);
  runGit(['switch', '--detach', id], dep);
  runGit(['update-index', '--cacheinfo', `160000,${ staged },dep`], cwd);
  assert.throws(() => readChange(cwd, env), /gitlink/i);
  runGit(['restore', '--staged', '--worktree', 'src', 'dep'], cwd);
  renameSync(dep, parked);
  assert.ok(readChange(cwd, env).text.includes(`-Subproject commit ${ id }\n`));
  renameSync(parked, dep);
  runGit(['rm', '--cached', 'dep'], cwd);
  writeFileSync(join(cwd, '.git/info/exclude'), 'dep/\n');
  assert.deepEqual(readChange(cwd, env).paths, ['dep']);
  writeFileSync(join(cwd, 'dep/local'), 'new\n');
  assert.throws(() => readChange(cwd, env), /submodule/i);
  writeFileSync(join(cwd, 'src/words.ts'), 'changed\n');
  assert.throws(() => readChange(cwd, env, id), /submodule/i);

  mkdirSync(join(cwd, 'moved'));
  runGit(['update-index', '--add', '--cacheinfo', `160000,${ id },moved`], cwd);
  assert.throws(() => readChange(cwd, env), /submodule/i);
  renameSync(dep, parked);
  symlinkSync('.', dep);
  runGit(['add', '-f', 'dep'], cwd);
  assert.match(readChange(cwd, env).text, /120000/);
  runGit(['update-index', '--force-remove', 'dep'], cwd);
  execFileSync('git', ['update-index', '--index-info'], {
    cwd, env, timeout: 5000, input: `160000 ${ id } 2\tdep\n160000 ${ staged } 3\tdep\n`,
  });
  assert.throws(() => readChange(cwd, env), /incomplete/i);
});

test('ordinary sparse checkout omissions do not block a complete review', (t) => {
  const { cwd, env } = makeLab(t);

  runGit(['sparse-checkout', 'set', '--cone', 'other'], cwd);
  writeFileSync(join(cwd, 'visible'), 'edit\n');
  runGit(['add', 'visible'], cwd);
  assert.deepEqual(readChange(cwd, env).paths, ['visible']);
});

function pad(lab: Lab, bytes: number): void {
  const file = join(lab.cwd, ADDED);

  runGit(['config', 'core.abbrev', '12'], lab.cwd);
  writeFileSync(file, 'x\n');
  runGit(['add', ADDED], lab.cwd);
  const extra = bytes - Buffer.byteLength(patch(lab));

  writeFileSync(file, `${ 'x'.repeat(extra + 1) }\n`);
  runGit(['add', ADDED], lab.cwd);
}

for (const bytes of [LIMIT - 1, LIMIT]) {
  test(`keeps the original Git headers at ${ String(bytes) } bytes`, (t) => {
    const lab = makeLab(t);

    pad(lab, bytes);
    const raw = patch(lab);

    assert.equal(Buffer.byteLength(raw), bytes);
    assert.equal(readChange(lab.cwd, lab.env).text, raw);
  });
}

test('accepts an encoded diff at the exact byte limit and binds the raw diff', (t) => {
  const lab = makeLab(t);

  pad(lab, LIMIT + SAVED);
  const raw = patch(lab);
  const change = readChange(lab.cwd, lab.env);

  assert.equal(Buffer.byteLength(raw), LIMIT + SAVED);
  assert.equal(Buffer.byteLength(change.text), LIMIT);
  assert.equal(change.text, raw.replace(ORIGINAL, SHORT).replace(LABELS, ''));
  assert.equal(change.tree, fingerprint(lab, raw));
});

test('refuses one byte beyond the encoded limit', (t) => {
  const lab = makeLab(t);

  pad(lab, LIMIT + SAVED + 1);
  assert.throws(() => readChange(lab.cwd, lab.env), /incomplete/);
});

test('deduplicates only exact headers and preserves ambiguous paths and hunk bytes', (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.cwd, 'src/words.ts'), 'diff same literal\n--- a/literal\né');
  writeFileSync(join(lab.cwd, 'src/odd name.txt'), 'diff new literal\n');
  runGit(['add', 'src/odd name.txt'], lab.cwd);
  pad(lab, LIMIT + 1);
  const raw = patch(lab);
  const expected = raw.replace(ORIGINAL, SHORT).replace(LABELS, '')
    .replace('diff --git a/src/words.ts b/src/words.ts\n', 'diff same src/words.ts\n')
    .replace('--- a/src/words.ts\n+++ b/src/words.ts\n', '');

  assert.equal(readChange(lab.cwd, lab.env).text, expected);
});

test('invalidates an encoded review after an unstaged same-size edit', (t) => {
  const lab = makeLab(t);
  const file = join(lab.cwd, 'src/words.ts');

  writeFileSync(file, 'before\n');
  pad(lab, LIMIT + 1);
  const before = readChange(lab.cwd, lab.env);

  writeFileSync(file, 'after!\n');
  const after = readChange(lab.cwd, lab.env);

  assert.match(after.text, /^diff same src\/words\.ts$/m);
  assert.notEqual(after.tree, before.tree);
});

test('refuses binary content even when header savings would fit', (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.cwd, 'src/words.ts'), Buffer.from([0, 1, 2]));
  pad(lab, LIMIT + 1);
  assert.throws(() => readChange(lab.cwd, lab.env), /binary/);
});

test('refuses undecodable text rather than reviewing replacement bytes', (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.cwd, 'src/words.ts'), Buffer.from([255, 10]));
  assert.throws(() => readChange(lab.cwd, lab.env), /incomplete/);
});

test('retains a literal replacement character in valid UTF-8', (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.cwd, 'src/words.ts'), '\uFFFD\n');
  assert.ok(readChange(lab.cwd, lab.env).text.includes('+\uFFFD\n'));
});

test('rejects an invalid UTF-8 path in the Git index without relying on the filesystem', (t) => {
  const lab = makeLab(t);
  const id = runGit(['rev-parse', 'HEAD:src/words.ts'], lab.cwd).trim();
  const header = Buffer.from(`100644 ${ id }\tsrc/invalid-`);
  const input = Buffer.concat([header, Buffer.from([255, 0])]);

  execFileSync('git', ['update-index', '-z', '--index-info'], {
    cwd: lab.cwd, env: lab.env, input, timeout: 5000,
  });
  writeFileSync(join(lab.cwd, 'src/words.ts'), 'ok\n');
  assert.throws(() => readChange(lab.cwd, lab.env), /incomplete/);
});

test('untracked files invalidate an otherwise encodable review', (t) => {
  const lab = makeLab(t);

  pad(lab, LIMIT + 1);
  writeFileSync(join(lab.cwd, 'missing.txt'), 'untracked\n');
  assert.throws(() => readChange(lab.cwd, lab.env), /Untracked/);
});

test('both roles select rules from both original paths of an encoded rename', (t) => {
  const lab = makeLab(t);
  const base = runGit(['rev-parse', 'HEAD'], lab.cwd).trim();

  runGit(['mv', 'src/words.ts', 'src/words.md'], lab.cwd);
  pad(lab, LIMIT + 1);
  const request = {
    env: lab.env, plugin: SOURCE, initial: lab.cwd, runtime: lab.root,
    session: 'root', profile: lab.codex, call: 'example', name: 'start',
    model: 'current', effort: 'medium', mode: 'read-only',
    args: { role: 'diff-reviewer', base, criteria: 'Check the change.' },
  };
  const alone = prepareTask(request);

  assert.equal(alone.instructions.includes(RULE), false);
  const stamp = { format: 1, epoch: 'started', turn: 'new', initial: lab.cwd };

  writeRecord(join(lab.root, 'orchestra/active.json'), stamp);
  writeRecord(join(lab.root, 'ordo/active.json'), stamp);

  const review = prepareTask(request);
  const hunt = prepareTask({ ...request, args: { ...request.args, role: 'bug-hunter' } });

  assert.equal(review.change.tree, hunt.change.tree);
  assert.equal(review.change.text, hunt.change.text);
  assert.deepEqual(review.change.paths, [ADDED, 'src/words.md', 'src/words.ts']);
  assert.ok(review.change.text.includes('rename from src/words.ts\nrename to src/words.md'));
  assert.ok(review.change.text.includes(SHORT));
  assert.ok(review.instructions.includes(RULE));
  assert.ok(hunt.instructions.includes(RULE));
  assert.match(review.instructions, /## MD-1\./);
  assert.match(hunt.instructions, /## MD-1\./);
  assert.match(review.instructions, /diff new PATH/);
  assert.match(hunt.instructions, /diff new PATH/);
  assert.equal(review.input, JSON.stringify({
    criteria: request.args.criteria, diff: review.change.text,
  }));
});

test('refuses a binary rename even when Git omits the binary hunk', (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.cwd, 'image.bin'), Buffer.from([0, 1, 2]));
  runGit(['add', 'image.bin'], lab.cwd);
  runGit(['commit', '-qm', 'test(project): add a binary file'], lab.cwd);
  runGit(['mv', 'image.bin', 'copy.bin'], lab.cwd);
  assert.throws(() => readChange(lab.cwd, lab.env), /binary/);
});

test('refuses NUL in a hunk even when attributes force a text diff', (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.cwd, '.gitattributes'), '*.ts diff\n');
  runGit(['add', '.gitattributes'], lab.cwd);
  writeFileSync(join(lab.cwd, 'src/words.ts'), 'start\0end\n');
  assert.ok(patch(lab).includes('start\0end'));
  assert.throws(() => readChange(lab.cwd, lab.env), /binary/);
});

test('a path changed after numstat cannot appear in a patch without its rules', (t) => {
  const lab = makeLab(t);
  const late = join(lab.cwd, 'late.md');
  const env = {
    ...lab.env, REAL_PATH: lab.env.PATH,
    PATH: `${ lab.root }${ delimiter }${ lab.env.PATH ?? '' }`,
  };

  writeFileSync(late, 'old\n');
  runGit(['add', 'late.md'], lab.cwd);
  runGit(['commit', '-qm', 'test(project): add a second path'], lab.cwd);
  writeFileSync(join(lab.cwd, 'src/words.ts'), 'changed\n');
  writeFileSync(join(lab.root, 'git'), [
    '#!/bin/sh', 'PATH="$REAL_PATH"', 'export PATH', 'git "$@" || exit 2',
    'case " $* " in *" --numstat "*) echo later > late.md ;; esac', '',
  ].join('\n'), { mode: 0o700 });

  const first = readChange(lab.cwd, env);
  const second = readChange(lab.cwd, lab.env);

  assert.deepEqual(first.paths, ['src/words.ts']);
  assert.doesNotMatch(first.text, /late\.md/);
  assert.deepEqual(second.paths, ['late.md', 'src/words.ts']);
  assert.match(second.text, /late\.md/);
  assert.notEqual(second.tree, first.tree);
});

test('preserves tab and line break characters in both names of a rename', (t) => {
  const lab = makeLab(t);
  const moved = 'src/new\tname\nhere.md';

  runGit(['mv', 'src/words.ts', moved], lab.cwd);
  assert.deepEqual(readChange(lab.cwd, lab.env).paths.toSorted(), [moved, 'src/words.ts']);
});

test('a nested reviewer sees the same paths, patch and index as the checkout root', (t) => {
  const lab = makeLab(t);
  const nested = join(lab.cwd, 'src');

  runGit(['config', 'diff.relative', 'true'], lab.cwd);
  writeFileSync(join(lab.cwd, 'top.md'), 'top-level change\n');
  runGit(['add', 'top.md'], lab.cwd);
  writeFileSync(join(nested, 'words.ts'), 'nested change\n');
  const root = readChange(lab.cwd, lab.env);

  assert.deepEqual(root.paths, ['src/words.ts', 'top.md']);
  assert.deepEqual(readChange(nested, lab.env), root);
});

test('an untracked file outside the starting subdirectory blocks the whole review', (t) => {
  const lab = makeLab(t);
  const nested = join(lab.cwd, 'src');

  writeFileSync(join(nested, 'words.ts'), 'changed\n');
  writeFileSync(join(lab.cwd, 'also.md'), 'outside\n');
  assert.throws(() => readChange(nested, lab.env), /Untracked/);
});

test('only Git ignore rules exempt local Yapus files from the untracked check', (t) => {
  const lab = makeLab(t);
  const folder = join(lab.cwd, '.yapus');

  mkdirSync(folder);
  writeFileSync(join(folder, 'helper.ts'), 'local helper\n');
  writeFileSync(join(lab.cwd, 'src/words.ts'), 'change\n');
  assert.throws(() => readChange(lab.cwd, lab.env), /Untracked/);
  writeFileSync(join(lab.cwd, '.git/info/exclude'), '.yapus/helper.ts\n');
  const change = readChange(lab.cwd, lab.env);

  assert.deepEqual(change.paths, ['src/words.ts']);
  assert.doesNotMatch(change.text, /local helper/);
});

test('exempts a builder patch from the shorten turn', (t) => {
  const lab = makeLab(t);
  const builder = prepareTask(task(lab, lab.cwd, {
    role: 'builder', paths: ['src/words.ts'], criteria: 'Return initials',
  }));

  assert.equal(shouldShorten(LONG, false, builder.structured), false);
});

test('exempts a finisher patch from the shorten turn', (t) => {
  const lab = makeLab(t);
  const finisher = prepareTask(task(lab, linked(lab), {
    role: 'finisher', plan: PLAN, slice: 'S1', paths: ['src/words.ts'],
    criteria: 'Return initials',
  }));

  assert.equal(shouldShorten(LONG, false, finisher.structured), false);
});

test('exempts a plan draft from the shorten turn', (t) => {
  const lab = makeLab(t);
  const writer = prepareTask(task(lab, lab.cwd, {
    role: 'plan-writer', paths: [PLAN], criteria: 'Plan the cache',
  }));

  assert.equal(shouldShorten(LONG, false, writer.structured), false);
});

test('keeps the shorten turn for a reader answer', (t) => {
  const lab = makeLab(t);
  const reader = prepareTask(task(lab, lab.cwd, {
    role: 'reader', paths: ['src/words.ts'], criteria: 'Identify the export',
  }));

  assert.equal(shouldShorten(LONG, false, reader.structured), true);
});

test('gives the plan writer the plan sections without the file and return lines', (t) => {
  const lab = makeLab(t);
  const { instructions } = prepareTask(task(lab, lab.cwd, {
    role: 'plan-writer', paths: [PLAN], criteria: 'Plan the cache',
  }));

  assert.match(instructions, /^Give the plan seven sections in this order: Goal, Facts/m);
  assert.match(instructions, /^- Acceptance: criteria numbered `A1` to `An`/m);
  assert.match(instructions,
    /^- Slices: a table of id \(`S1` to `Sn`, padded to the width/m);
  assert.match(instructions, /^A step that runs for many minutes outside a finisher/m);
  assert.match(instructions, /^When the brief names an `agreement.md`/m);
  assert.match(instructions, /^When the brief names a review of the plan, fold each defect/m);
  assert.match(instructions, /^- Sub-plans is a table of id \(`SP1` to `SPn`\)/m);
  assert.ok(instructions.includes('`## Acceptance`'));
  assert.doesNotMatch(instructions, /Returns the plan's path/);
  assert.doesNotMatch(instructions, /^Read the sources the brief names/m);
  assert.doesNotMatch(instructions, /^Write to `\.yapus/m);
  assert.doesNotMatch(instructions, /^Return the plan's path/m);
  assert.doesNotMatch(instructions, /Claude Code tells/);
});

test('gives the diff reviewer how a defect is judged without the brief and return lines', (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.cwd, 'src/words.ts'), 'changed\n');
  const { instructions } = prepareTask(task(lab, lab.cwd, {
    role: 'diff-reviewer', criteria: 'Check the change.',
  }));

  assert.match(instructions, /^- Judge in this order: correctness/m);
  assert.match(instructions, /^- Take a stated intent/m);
  assert.match(instructions,
    /^- Check the diff against the standards that cover its files, and by hand/m);
  assert.match(instructions, /^- Rate each finding a defect or a nit\./m);
  assert.doesNotMatch(instructions, /^## How to judge/m);
  assert.doesNotMatch(instructions, /^Read the diff from the file/m);
  assert.doesNotMatch(instructions, /^- After DONE, on the next line, the verdict/m);
  assert.doesNotMatch(instructions, /^- Every finding you have/m);
});

test('refuses a plan writer whose definition lacks the section on the plan', (t) => {
  const lab = makeLab(t);
  const request = task(lab, lab.cwd, {
    role: 'plan-writer', paths: [PLAN], criteria: 'Plan the cache',
  });

  assert.throws(() => prepareTask({ ...request, plugin: withoutHeadings(lab, 'plan-writer') }),
    /Missing text under ## The plan/);
});

test('refuses a diff reviewer whose definition lacks the section on judging', (t) => {
  const lab = makeLab(t);
  const request = task(lab, lab.cwd, { role: 'diff-reviewer', criteria: 'Check the change.' });

  writeFileSync(join(lab.cwd, 'src/words.ts'), 'changed\n');
  assert.throws(() => prepareTask({ ...request, plugin: withoutHeadings(lab, 'diff-reviewer') }),
    /Missing text under ## How to judge/);
});

test('reads a builder source from the repository root in a session started below it', (t) => {
  const lab = makeLab(t);
  const builder = prepareTask(task(lab, join(lab.cwd, 'src'), {
    role: 'builder', paths: ['src/words.ts'], criteria: 'Return initials',
  }));

  assert.equal(builder.change.text, JSON.stringify([{ path: 'src/words.ts', text: BEFORE }]));
});

test('selects the Yapus source rules for a session started below its root', (t) => {
  const lab = makeLab(t);
  const nested = join(lab.cwd, 'src');
  const stamp = { format: 1, epoch: 'started', turn: 'new', initial: nested };

  touch(join(lab.cwd, 'plugins/ordo/paths.json'));
  touch(join(lab.cwd, 'standards/PRINCIPLES.md'));
  touch(join(lab.cwd, 'hooks/ordo/machine/main.ts'));
  writeRecord(join(lab.root, 'orchestra/active.json'), stamp);
  writeRecord(join(lab.root, 'ordo/active.json'), stamp);
  const builder = prepareTask(task(lab, nested, {
    role: 'builder', paths: ['hooks/git/forward'], criteria: 'Forward the hook',
  }));

  assert.match(builder.instructions, /^## BASH-1\./m);
});

test('reads the plan writer plan from the main checkout in a linked worktree', (t) => {
  const lab = makeLab(t);
  const writer = prepareTask(task(lab, linked(lab), {
    role: 'plan-writer', paths: [PLAN], criteria: 'Plan the cache',
  }));

  assert.match(writer.change.text, /# Primary/);
});
