import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { dispatch } from '../../../hooks/codex/orchestra/jobs/dispatch.ts';
import { reserve, settle } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import type { Invocation } from '../../../hooks/codex/orchestra/register.ts';
import { readChange } from '../../../hooks/codex/orchestra/review/read-change.ts';
import { verdict } from '../../../hooks/codex/orchestra/review/verdict.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import type { Fields } from '../../../hooks/shared/files/read-record.ts';
import { runGit } from '../../helpers/run-git.ts';
import { type Lab, makeLab } from '../fixtures/make-lab.ts';

const PRIVATE = /private state or credential files/;

// The effort is one no worker accepts, so a start that passes the refusal stops before
// any launch.
function start(lab: Lab, args: Fields): Invocation {
  return {
    env: lab.env, plugin: SOURCE, initial: lab.cwd, runtime: lab.root, client: 'test',
    session: 'root', profile: lab.codex, call: 'review', name: 'start', model: 'current',
    effort: 'none', mode: 'read-only', args: { criteria: 'Check the change.', ...args },
  };
}

test('refuses no diff and covers both sides of a real rename', (t) => {
  const lab = makeLab(t);

  assert.throws(() => readChange(lab.cwd, lab.env), /empty/);
  runGit(['mv', 'src/words.ts', 'src/renamed.ts'], lab.cwd);

  const before = readChange(lab.cwd, lab.env);

  assert.deepEqual(before.paths.toSorted(), ['src/renamed.ts', 'src/words.ts']);
  writeFileSync(join(lab.cwd, 'src/renamed.ts'), 'changed\n');
  assert.notEqual(readChange(lab.cwd, lab.env).tree, before.tree);
});

test('refuses a review of a staged environment file', async (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.cwd, '.env'), 'TOKEN=fixture\n');
  runGit(['add', '.env'], lab.cwd);
  await assert.rejects(dispatch(start(lab, { role: 'diff-reviewer' }), new Map()), PRIVATE);
});

test('refuses a review of a staged direnv file', async (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.cwd, '.envrc'), 'export TOKEN=fixture\n');
  runGit(['add', '.envrc'], lab.cwd);
  await assert.rejects(dispatch(start(lab, { role: 'diff-reviewer' }), new Map()), PRIVATE);
});

test('lets a review of a source named after direnv past the private path refusal',
  async (t) => {
    const lab = makeLab(t);

    writeFileSync(join(lab.cwd, 'src/envrc.ts'), 'export const shell = "zsh";\n');
    runGit(['add', 'src/envrc.ts'], lab.cwd);
    await assert.rejects(dispatch(start(lab, { role: 'diff-reviewer' }), new Map()),
      /Unknown effort/);
  });

test('refuses a review of a staged certificate', async (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.cwd, 'src/server.pem'), 'fixture certificate\n');
  runGit(['add', 'src/server.pem'], lab.cwd);
  await assert.rejects(dispatch(start(lab, { role: 'diff-reviewer' }), new Map()), PRIVATE);
});

test('refuses a review of a key renamed to another name', async (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.cwd, 'deploy.key'), 'fixture key\n');
  runGit(['add', 'deploy.key'], lab.cwd);
  runGit(['commit', '-qm', 'test(project): add a key'], lab.cwd);
  runGit(['mv', 'deploy.key', 'deploy.txt'], lab.cwd);
  await assert.rejects(dispatch(start(lab, { role: 'diff-reviewer' }), new Map()), PRIVATE);
});

test('names each private path a refused review holds', async (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.cwd, 'deploy.key'), 'fixture key\n');
  runGit(['add', 'deploy.key'], lab.cwd);
  runGit(['commit', '-qm', 'test(project): add a key'], lab.cwd);
  runGit(['mv', 'deploy.key', 'deploy.txt'], lab.cwd);
  writeFileSync(join(lab.cwd, '.env'), 'TOKEN=fixture\n');
  runGit(['add', '.env'], lab.cwd);
  await assert.rejects(dispatch(start(lab, { role: 'diff-reviewer' }), new Map()), {
    message: 'Do not send private state or credential files to a worker: .env, deploy.key',
  });
});

test('refuses a hunt over a commit that holds an environment file', async (t) => {
  const lab = makeLab(t);
  const base = runGit(['rev-parse', 'HEAD'], lab.cwd).trim();

  writeFileSync(join(lab.cwd, '.env.local'), 'TOKEN=fixture\n');
  runGit(['add', '.env.local'], lab.cwd);
  runGit(['commit', '-qm', 'test(project): add an environment file'], lab.cwd);
  await assert.rejects(dispatch(start(lab, { role: 'bug-hunter', base }), new Map()), PRIVATE);
});

test('lets a review of an ordinary diff past the private path refusal', async (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.cwd, 'src/words.ts'), 'export const count = 1;\n');
  await assert.rejects(dispatch(start(lab, { role: 'diff-reviewer' }), new Map()),
    /Unknown effort/);
});

test('answers a status call with the cause of a failed diff read, never a stale tree',
  async (t) => {
    const lab = makeLab(t);
    const directory = join(lab.root, 'orchestra');
    const bin = join(lab.root, 'bin');

    writeFileSync(join(lab.cwd, 'src/words.ts'), 'export const count = 1;\n');
    const { id } = reserve(directory, {
      role: 'diff-reviewer', call: 'review', limit: 60, capacity: 2, generation: 1,
      tree: readChange(lab.cwd, lab.env).tree, paths: ['src/words.ts'],
    });

    settle(directory, id, { generation: 1, state: 'completed', verdict: 'APPROVE' });
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), '#!/bin/sh\ncase " $* " in *" diff "*) kill -9 $$;; esac\n'
      + 'PATH="${PATH#*:}" exec git "$@"\n', { mode: 0o755 });
    const env = { ...lab.env, PATH: `${ bin }:${ lab.env.PATH ?? '' }` };

    await assert.rejects(dispatch({ ...start(lab, { id }), name: 'status', env }, new Map()),
      /killed by SIGKILL/);
  });

test('requires an exact verdict and a concrete defect on REWORK', () => {
  assert.equal(verdict('APPROVE', ['words.ts']), 'APPROVE');
  assert.equal(verdict('not APPROVE', ['words.ts']), undefined);
  assert.equal(verdict('REWORK', ['words.ts']), undefined);
  assert.equal(verdict('REWORK\nelse.ts:1 wrong index', ['words.ts']), undefined);
  assert.equal(verdict('REWORK\nwords.ts:2 index becomes the radix', ['words.ts']), 'REWORK');
});

test('reads the defect path of a REWORK line that cites a second location', () => {
  const paths = ['words.ts'];

  assert.equal(verdict('REWORK\nwords.ts:2 repeats else.ts:9 here', paths), 'REWORK');
  assert.equal(verdict('REWORK\nelse.ts:9 repeats words.ts:2 here', paths), undefined);
});

test('reads the defect path of a file whose name holds a colon', () => {
  const paths = ['notes:2 draft.md'];

  assert.equal(verdict('REWORK\nnotes:2 draft.md:5 see a.ts:3 here', paths), 'REWORK');
  assert.equal(verdict('REWORK\nnotes:2 wrong heading', paths), undefined);
});

test('keeps nearby unchanged declarations in a review when the whole patch fits', (t) => {
  const lab = makeLab(t);
  const file = join(lab.cwd, 'src/words.ts');
  const code = `const DEFAULT = 5;\n${ '// independent line\n'.repeat(24) }`;

  writeFileSync(file, code);
  runGit(['add', 'src/words.ts'], lab.cwd);
  runGit(['commit', '-qm', 'test(project): add an unchanged default'], lab.cwd);
  writeFileSync(file, `${ code }export const count = DEFAULT;\n`);
  const { text } = readChange(lab.cwd, lab.env);

  assert.match(text, /^ const DEFAULT = 5;$/m);
  assert.match(text, /\+export const count = DEFAULT;/);
});

test('keeps the complete compact diff when adding context would exceed the limit', (t) => {
  const lab = makeLab(t);
  const file = join(lab.cwd, 'src/words.ts');
  const code = (`// ${ 'a'.repeat(6000) }\n`).repeat(40);

  writeFileSync(file, code);
  runGit(['add', 'src/words.ts'], lab.cwd);
  runGit(['commit', '-qm', 'test(project): add long lines'], lab.cwd);
  writeFileSync(file, `${ code }export const count = 1;\n`);
  const { text } = readChange(lab.cwd, lab.env);

  assert.match(text, /\+export const count = 1;/);
  assert.ok(Buffer.byteLength(text) < 128 * 1024);
  writeFileSync(file, code + 'b'.repeat(150000));
  assert.throws(() => readChange(lab.cwd, lab.env), /incomplete/);
});
