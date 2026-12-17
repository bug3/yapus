import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { prepareTask } from '../../../hooks/codex/orchestra/roles/prepare-task.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { RULE } from '../fixtures/install-probe.ts';
import { readChange } from '../../../hooks/codex/orchestra/review/read-change.ts';
import { runGit as readGit } from '../../../hooks/shared/git/run-git.ts';
import { runGit } from '../../helpers/run-git.ts';
import { type Lab, makeLab } from '../fixtures/make-lab.ts';

const LIMIT = 128 * 1024;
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

function patch(lab: Lab): string {
  return git(lab, ['diff', '--no-ext-diff', '--no-textconv', '--no-color',
    '--find-renames', '--unified=3', 'HEAD', '--']);
}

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
  const tree = createHash('sha256').update(git(lab, ['rev-parse', 'HEAD'])).update(raw)
    .update(git(lab, ['ls-files', '--stage', '-z']))
    .update(git(lab, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])).digest('hex');

  assert.equal(Buffer.byteLength(raw), LIMIT + SAVED);
  assert.equal(Buffer.byteLength(change.text), LIMIT);
  assert.equal(change.text, raw.replace(ORIGINAL, SHORT).replace(LABELS, ''));
  assert.equal(change.tree, tree);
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
    env: lab.env, plugin: SOURCE, initial: lab.cwd, runtime: lab.root, client: 'test',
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
