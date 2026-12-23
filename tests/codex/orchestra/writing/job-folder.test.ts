import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync,
  rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  recordFolder, reserve, settle, snapshot,
} from '../../../../hooks/codex/orchestra/jobs/ledger.ts';
import { author } from '../../../../hooks/codex/orchestra/jobs/observe-proposal.ts';
import {
  type Folder, landFolder, openFolder, removeFolder,
} from '../../../../hooks/codex/orchestra/worker/job-folder.ts';
import { hashText } from '../../../../hooks/shared/files/hash-text.ts';
import { getGitEnv, runGit } from '../../../helpers/run-git.ts';
import { BEFORE, type Lab, makeLab } from '../../fixtures/make-lab.ts';

const START = {
  role: 'builder', call: 'new', limit: 60, capacity: 2, tree: 'tree', generation: 1,
  paths: ['src/words.ts'],
} as const;

interface Opened {
  readonly lab: Lab;
  readonly directory: string;
  readonly job: string;
  readonly folder: Folder;
}

function open(t: TestContext, lab = makeLab(t), base?: string): Opened {
  const directory = join(lab.root, 'runtime', 'orchestra');
  const job = randomUUID();
  const opened = openFolder({
    initial: lab.cwd, env: lab.env, directory, job, role: 'builder',
    ...base === undefined ? {} : { base },
  });

  assert.equal(opened.kind, 'opened', opened.kind === 'refused' ? opened.reason : '');

  return { lab, directory, job, folder: opened.folder };
}

// What the main repository shows: its refs other than the jobs', its HEAD and its status.
function mainState(lab: Lab): string {
  return [
    runGit(['for-each-ref', '--format=%(refname) %(objectname)', '--exclude=refs/yapus/'],
      lab.cwd),
    runGit(['rev-parse', 'HEAD'], lab.cwd),
    runGit(['status', '--porcelain=v2', '--untracked-files=all'], lab.cwd),
  ].join('\n');
}

// A commit made in the job folder, as its worker would make it.
function commit(folder: Folder, files: readonly (readonly [string, string])[]): string {
  for (const [name, text] of files) {
    writeFileSync(join(folder.tree, name), text);
  }

  runGit(['add', '--', ...files.map(([name]) => name)], folder.tree);
  runGit(['commit', '-qm', 'feat(project): add the worker change'], folder.tree);

  return runGit(['rev-parse', 'HEAD'], folder.tree).trim();
}

function hasRef(lab: Lab, ref: string): boolean {
  return spawnSync('git', ['show-ref', '--verify', '--quiet', ref], {
    cwd: lab.cwd, env: getGitEnv(process.env), timeout: 10000,
  }).status === 0;
}

test('opens a clone at the base on its own branch with the main identity and hooks', (t) => {
  const lab = makeLab(t);
  const first = runGit(['rev-parse', 'HEAD'], lab.cwd).trim();

  mkdirSync(join(lab.cwd, 'node_modules'));
  writeFileSync(join(lab.cwd, 'src/words.ts'), 'export const later = 1;\n');
  runGit(['commit', '-qam', 'feat(project): add a later commit'], lab.cwd);

  const before = mainState(lab);
  const { folder, job } = open(t, lab, first);
  const config = (key: string) => runGit(['config', '--file', join(folder.git, 'config'),
    '--get', key], lab.cwd).trim();

  assert.equal(folder.base, first);
  assert.equal(folder.branch, `yapus/builder/${ job }`);
  assert.equal(runGit(['rev-parse', 'HEAD'], folder.tree).trim(), first);
  assert.equal(runGit(['symbolic-ref', '--short', 'HEAD'], folder.tree).trim(), folder.branch);
  assert.equal(readFileSync(join(folder.tree, 'src/words.ts'), 'utf8'), BEFORE);
  assert.equal(config('user.name'), 'Lab');
  assert.equal(config('user.email'), 'test@example.invalid');
  assert.equal(config('core.hooksPath'), join(realpathSync(lab.cwd), '.git/hooks'));
  assert.equal(readlinkSync(join(folder.tree, 'node_modules')), join(lab.cwd, 'node_modules'));
  assert.ok(existsSync(join(folder.git, 'objects/info/alternates')));
  assert.ok(existsSync(folder.tmp));
  assert.equal(mainState(lab), before);
});

test('refuses a base that is not a commit and a checkout without Git, leaving no folder', (t) => {
  const lab = makeLab(t);
  const directory = join(lab.root, 'runtime', 'orchestra');
  const job = randomUUID();
  const where = { initial: lab.cwd, env: lab.env, directory, job, role: 'builder' };
  const plain = join(lab.root, 'plain');

  mkdirSync(plain);
  assert.deepEqual(openFolder({ ...where, base: 'nope' }),
    { kind: 'refused', reason: 'The base nope is not a commit' });
  assert.deepEqual(openFolder({ ...where, initial: plain }),
    { kind: 'refused', reason: 'No Git repository in the main checkout' });
  assert.equal(existsSync(join(directory, 'workers', job)), false);
});

test('keeps work inside a submodule directory during cleanup', (t) => {
  const lab = makeLab(t);
  const head = runGit(['rev-parse', 'HEAD'], lab.cwd).trim();

  runGit(['update-index', '--add', '--cacheinfo', '160000', head, 'vendor'], lab.cwd);
  runGit(['commit', '-qm', 'test(project): add a gitlink'], lab.cwd);
  const { folder, directory } = open(t, lab);
  const file = join(folder.tree, 'vendor/notes');

  assert.deepEqual(landFolder(folder, lab.cwd, lab.env).left, []);
  writeFileSync(file, 'unfinished');
  removeFolder(folder, undefined, { directory, initial: lab.cwd, env: lab.env });
  assert.equal(readFileSync(file, 'utf8'), 'unfinished');
});

test('lands the job branch under its own ref and reads commits and leftovers there', (t) => {
  const { lab, folder, job } = open(t);
  const before = mainState(lab);
  const made = commit(folder, [['src/words.ts', 'export const answer = 42;\n'],
    ['src/letters.ts', 'export const letter = "a";\n'], ['src/mode.ts', 'export {};\n']]);
  const clean = landFolder(folder, lab.cwd, lab.env);

  assert.deepEqual(clean, {
    ref: `refs/yapus/jobs/${ job }`, head: made, commits: [made],
    replay: { paths: ['src/letters.ts', 'src/mode.ts', 'src/words.ts'] },
    paths: ['src/letters.ts', 'src/mode.ts', 'src/words.ts'], left: [],
  });
  assert.equal(runGit(['cat-file', '-t', made], lab.cwd).trim(), 'commit');

  // A committed file replaced by an empty folder, which Git would not show.
  rmSync(join(folder.tree, 'src/letters.ts'));
  mkdirSync(join(folder.tree, 'src/letters.ts'));
  writeFileSync(join(folder.tree, 'src/loose.ts'), 'export {};\n');
  symlinkSync('src', join(folder.tree, 'link'));
  chmodSync(join(folder.tree, 'src/words.ts'), 0o755);
  // Git reads the owner's executable bit alone, so this file stays as committed.
  chmodSync(join(folder.tree, 'src/mode.ts'), 0o654);

  const dirty = landFolder(folder, lab.cwd, lab.env);

  assert.deepEqual(dirty.left, ['link', 'src/letters.ts', 'src/loose.ts', 'src/words.ts']);
  assert.equal(mainState(lab), before);
});

test('checks every replayed path but attributes only the final staged change', (t) => {
  const { lab, directory, folder } = open(t);
  const paths = ['src/words.ts', 'src/temporary.ts'];
  const plan = '.yapus/plans/2026-12/check/plan.md';

  mkdirSync(join(lab.cwd, '.yapus/plans/2026-12/check'), { recursive: true });
  writeFileSync(join(lab.cwd, plan), '# Plan');
  const { id } = reserve(directory, {
    ...START, role: 'finisher', paths, plan, planDigest: hashText('# Plan'),
  });
  const first = commit(folder, [['src/temporary.ts', 'export {};\n']]);

  runGit(['rm', '-q', 'src/temporary.ts'], folder.tree);
  const last = commit(folder, [['src/words.ts', 'export const answer = 42;\n']]);
  const landing = landFolder(folder, lab.cwd, lab.env);

  assert.deepEqual(landing.commits, [first, last]);
  assert.deepEqual(landing.paths, ['src/words.ts']);
  assert.ok(settle(directory, id, { state: 'completed', generation: 1, verdict: 'COMMITTED',
    folder: { ...folder, ...landing } }));
  runGit(['cherry-pick', '--no-commit', `${ folder.base }..${ landing.ref }`], lab.cwd);
  const request = { initial: lab.cwd, env: lab.env };

  assert.deepEqual(author(directory, ['src/words.ts'], request), { author: id });
  assert.deepEqual(author(directory, paths, request), {});
  runGit(['restore', '--staged', 'src/words.ts'], lab.cwd);
  assert.deepEqual(author(directory, ['src/words.ts'], request), {});
  assert.deepEqual(landing.replay, { paths: ['src/temporary.ts', 'src/words.ts'] });
});

test('runs no fsmonitor and no textconv a worker set in its folder on landing', (t) => {
  const { lab, folder } = open(t);
  const fsmonitor = join(lab.root, 'fsmonitor-marker');
  const textconv = join(lab.root, 'textconv-marker');
  const config = join(folder.git, 'config');

  commit(folder, [['.gitattributes', '* diff=mark\n'], ['src/words.ts', 'export {};\n']]);
  runGit(['config', '--file', config, 'core.fsmonitor', `touch ${ fsmonitor }; false`],
    lab.cwd);
  runGit(['config', '--file', config, 'diff.mark.textconv', `touch ${ textconv }; cat`],
    lab.cwd);
  writeFileSync(join(folder.tree, 'src/words.ts'), 'export const loose = 1;\n');

  const landing = landFolder(folder, lab.cwd, lab.env);

  assert.deepEqual(landing.left, ['src/words.ts']);
  assert.equal(existsSync(fsmonitor), false);
  assert.equal(existsSync(textconv), false);

  // Git with the job folder as its repository runs both, so the markers above can appear.
  runGit(['status', '--porcelain'], folder.tree);
  runGit(['diff', folder.base, 'HEAD'], folder.tree);
  assert.ok(existsSync(fsmonitor));
  assert.ok(existsSync(textconv));
});

// An executable script that writes the marker of its name into the folder markers.
function plant(path: string, markers: string, name: string): void {
  writeFileSync(path, `#!/bin/sh\ntouch ${ join(markers, name) }\n`, { mode: 0o755 });
}

test('runs no command, hook or upload-pack hook a worker planted in its git folder', (t) => {
  const { lab, folder } = open(t);
  const markers = join(lab.root, 'markers');
  const planted = join(lab.root, 'planted-hooks');
  const config = join(folder.git, 'config');
  const set = (key: string, value: string) => {
    runGit(['config', '--file', config, key, value], lab.cwd);
  };

  commit(folder, [['src/words.ts', 'export {};\n']]);

  for (const path of [markers, planted, join(folder.git, 'hooks')]) {
    mkdirSync(path, { recursive: true });
  }

  for (const hook of ['post-checkout', 'reference-transaction', 'pre-auto-gc']) {
    plant(join(folder.git, 'hooks', hook), markers, `${ hook }-hooks`);
    plant(join(planted, hook), markers, `${ hook }-path`);
    plant(join(lab.cwd, '.git/hooks', hook), markers, `${ hook }-main`);
  }

  set('uploadpack.packObjectsHook', `touch ${ join(markers, 'pack-objects') }; git`);
  set('core.fsmonitor', `touch ${ join(markers, 'fsmonitor') }; false`);
  set('core.sshCommand', `touch ${ join(markers, 'ssh') }; false`);
  set('core.hooksPath', planted);

  const landing = landFolder(folder, lab.cwd, lab.env);

  assert.equal(landing.commits.length, 1);
  assert.deepEqual(landing.left, []);
  assert.deepEqual(readdirSync(markers), []);

  // Git with the job folder as its repository runs the planted hooks, and a ref update
  // in the main repository runs its own.
  runGit(['update-ref', 'refs/heads/control', 'HEAD'], folder.tree);
  runGit(['update-ref', 'refs/heads/control', 'HEAD'], lab.cwd);
  assert.ok(existsSync(join(markers, 'reference-transaction-path')));
  assert.ok(existsSync(join(markers, 'reference-transaction-main')));
});

test('removes a folder and its ref only when the job left nothing', (t) => {
  const { lab, directory, folder } = open(t);
  const landing = landFolder(folder, lab.cwd, lab.env);

  assert.deepEqual(landing.left, []);
  removeFolder(folder, landing, { directory, initial: lab.cwd, env: lab.env });
  assert.equal(existsSync(folder.root), false);
  assert.equal(hasRef(lab, landing.ref), false);

  const fresh = open(t, lab);

  removeFolder(fresh.folder, undefined, { ...fresh, initial: lab.cwd, env: lab.env });
  assert.equal(existsSync(fresh.folder.root), false);
  assert.equal(hasRef(lab, `refs/yapus/jobs/${ fresh.job }`), false);

  const committed = open(t, lab);

  commit(committed.folder, [['src/words.ts', 'export {};\n']]);
  removeFolder(committed.folder, undefined, { ...committed, initial: lab.cwd, env: lab.env });
  assert.ok(existsSync(join(committed.folder.tree, 'src/words.ts')));
  assert.ok(hasRef(lab, `refs/yapus/jobs/${ committed.job }`));

  const loose = open(t, lab);

  writeFileSync(join(loose.folder.tree, 'loose.txt'), 'kept\n');
  removeFolder(loose.folder, undefined, { ...loose, initial: lab.cwd, env: lab.env });
  assert.ok(existsSync(join(loose.folder.tree, 'loose.txt')));
});

test('keeps staged work after the worker removes the working copy', (t) => {
  const { lab, directory, folder } = open(t);
  const file = join(folder.tree, 'staged.txt');

  writeFileSync(file, 'kept\n');
  runGit(['add', 'staged.txt'], folder.tree);
  rmSync(file);
  removeFolder(folder, undefined, { directory, initial: lab.cwd, env: lab.env });

  assert.ok(existsSync(folder.root));
  assert.equal(runGit(['show', ':staged.txt'], folder.tree), 'kept\n');
});

test('keeps a folder whose work lies in a stash, on another branch or in a worktree', (t) => {
  const lab = makeLab(t);
  const stashed = open(t, lab);
  const side = open(t, lab);
  const linked = open(t, lab);
  const owner = { directory: stashed.directory, initial: lab.cwd, env: lab.env };

  writeFileSync(join(stashed.folder.tree, 'src/words.ts'), 'export {};\n');
  runGit(['stash', '--quiet'], stashed.folder.tree);
  removeFolder(stashed.folder, undefined, owner);
  assert.ok(existsSync(stashed.folder.git));

  runGit(['checkout', '--quiet', '-b', 'side'], side.folder.tree);
  commit(side.folder, [['src/words.ts', 'export {};\n']]);
  runGit(['checkout', '--quiet', side.folder.branch], side.folder.tree);
  removeFolder(side.folder, undefined, owner);
  assert.ok(existsSync(side.folder.git));

  runGit(['worktree', 'add', '--quiet', '--detach', join(linked.folder.tmp, 'other')],
    linked.folder.tree);
  removeFolder(linked.folder, undefined, owner);
  assert.ok(existsSync(linked.folder.git));
});

test('removes a fresh folder when the global config names reftable refs', (t) => {
  const lab = makeLab(t);

  writeFileSync(join(lab.env.HOME ?? '', '.gitconfig'),
    '[init]\n\tdefaultRefFormat = reftable\n');

  const { directory, folder } = open(t, lab);

  removeFolder(folder, undefined, { directory, initial: lab.cwd, env: lab.env });
  assert.equal(existsSync(folder.root), false);
});

test('refuses to remove a folder outside the workers folder', (t) => {
  const { lab, directory, folder, job } = open(t);
  const landing = landFolder(folder, lab.cwd, lab.env);
  const elsewhere = join(lab.root, 'elsewhere', job);

  mkdirSync(elsewhere, { recursive: true });
  assert.throws(() => {
    removeFolder({ ...folder, root: elsewhere }, landing,
      { directory, initial: lab.cwd, env: lab.env });
  }, /which is no job folder/);
  assert.ok(existsSync(elsewhere));
  assert.ok(existsSync(folder.root));
});

test('records a folder only while its job is reserved at that generation', (t) => {
  const { directory, folder } = open(t);
  const { id } = reserve(directory, START);

  assert.equal(recordFolder(directory, id, { generation: 2, folder }), false);
  assert.equal(recordFolder(directory, id, { generation: 1, folder }), true);
  assert.deepEqual(snapshot(directory).jobs[0]?.folder, folder);
  assert.equal(settle(directory, id, { state: 'running', generation: 1 }), true);
  assert.equal(recordFolder(directory, id, { generation: 1, folder }), false);

  const landed = { ...folder, head: folder.base, commits: [], paths: [], left: [] };

  assert.equal(settle(directory, id, { state: 'completed', generation: 1, folder: landed }),
    true);
  assert.deepEqual(snapshot(directory).jobs[0]?.folder, landed);
});
