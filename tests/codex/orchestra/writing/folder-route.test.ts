import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { setOption } from '../../../../hooks/codex/orchestra/commands/set-option.ts';
import { dispatch, type Jobs } from '../../../../hooks/codex/orchestra/jobs/dispatch.ts';
import { snapshot } from '../../../../hooks/codex/orchestra/jobs/ledger.ts';
import type { Invocation } from '../../../../hooks/codex/orchestra/register.ts';
import {
  type Access, openWorker, verifyAccess,
} from '../../../../hooks/codex/orchestra/worker/open-worker.ts';
import type { Fields } from '../../../../hooks/shared/files/read-record.ts';
import { codexStateRoot } from '../../../../hooks/shared/store/layout/machine-store.ts';
import { getGitEnv, runGit } from '../../../helpers/run-git.ts';
import { BEFORE, type Lab, makeLab, PATCH } from '../../fixtures/make-lab.ts';

const REPOSITORY = join(import.meta.dirname, '..', '..', '..', '..');
const SESSION = 'current';
const THREAD = 'worker-thread';
const TURN = 'worker-turn';
const AFTER = 'export const words = 1;\n';

type Open = typeof openWorker;
type Folder = Extract<Access, { kind: 'folder' }>;

// What a fake worker does with the access it got before it answers; the answer it returns, or
// undefined for a turn that never ends.
type Behave = (access: Access) => string | undefined;

interface Fake {
  readonly open: Open;
  readonly seen: Access['kind'][];
}

// A worker that runs no Codex: it acts on its access, then answers its one turn.
function fake(behave: Behave): Fake {
  const seen: Access['kind'][] = [];
  const open: Open = (request, task, notify) => {
    const access = task.access ?? { kind: 'read-only' };

    assert.equal(request.session, SESSION);

    seen.push(access.kind);
    const answer = behave(access);

    task.started(THREAD);

    return Promise.resolve({
      threadId: THREAD, close: () => Promise.resolve(), server: {
        close: () => undefined, stopped: new Promise<void>(() => undefined),
        call: (method: string): Promise<Fields> => {
          if (method === 'turn/start' && answer !== undefined) {
            setImmediate(() => {
              notify('item/completed', {
                threadId: THREAD, item: { type: 'agentMessage', text: answer },
              });
              notify('turn/completed', {
                threadId: THREAD, turn: { id: TURN, status: 'completed' },
              });
            });
          }

          return Promise.resolve(method === 'turn/start' ? { turn: { id: TURN } } : {});
        },
      },
    });
  };

  return { open, seen };
}

function setup(t: TestContext): Lab {
  const lab = makeLab(t);

  setOption({ dataDir: codexStateRoot(lab.env), sessionId: SESSION }, 'switch', ['on']);

  return lab;
}

function start(lab: Lab, args: Fields, mode = 'workspace-write'): Invocation {
  return {
    call: randomUUID(), name: 'start', session: SESSION, initial: lab.cwd, runtime: lab.root,
    profile: lab.codex, plugin: REPOSITORY, model: 'parent', effort: 'high', mode, env: lab.env,
    args: { role: 'builder', criteria: 'Change the words.', paths: ['src/words.ts'], ...args },
  };
}

function ask(lab: Lab, name: string, id: string): Invocation {
  return { ...start(lab, {}), name, args: { id } };
}

// Starts a job, waits for it to end and returns its result.
async function launch(lab: Lab, request: Invocation, open: Open): Promise<Fields> {
  const jobs: Jobs = new Map();
  const { id } = await dispatch(request, jobs, open);

  assert.equal(typeof id, 'string');

  while (jobs.has(String(id))) {
    await wait(10);
  }

  return { ...await dispatch(ask(lab, 'result', String(id)), jobs), id };
}

function folderOf(lab: Lab, id: unknown): string {
  return join(lab.root, 'orchestra', 'workers', String(id));
}

function hasRef(lab: Lab, id: unknown): boolean {
  return spawnSync('git', ['show-ref', '--verify', '--quiet', `refs/yapus/jobs/${ String(id) }`],
    { cwd: lab.cwd, env: getGitEnv(process.env), timeout: 10000 }).status === 0;
}

function writeIn(access: Access, files: readonly (readonly [string, string])[]): Folder {
  assert.equal(access.kind, 'folder');

  for (const [name, text] of files) {
    writeFileSync(join(access.cwd, name), text);
  }

  return access;
}

function commitIn(access: Access, files: readonly (readonly [string, string])[]): void {
  const folder = writeIn(access, files);

  runGit(['add', '--', ...files.map(([name]) => name)], folder.cwd);
  runGit(['commit', '-qm', 'feat(project): add the worker change'], folder.cwd);
}

// A worker that answers a proposal on the read-only route and does what it is given in a folder.
function proposing(inFolder: Behave): Fake {
  return fake((access) => access.kind === 'read-only' ? PATCH : inFolder(access));
}

test('refuses ignored files and dangling links at a new landing destination', async (t) => {
  const lab = setup(t);
  const name = "src/new's.ts";
  const path = join(lab.cwd, name);
  const worker = fake((access) => {
    commitIn(access, [[name, AFTER]]);

    return 'DONE';
  });
  const reply = await launch(lab, start(lab, { paths: [name] }), worker.open);

  assert.equal(typeof reply.land, 'string');
  const land = () => spawnSync('sh', ['-c', String(reply.land)], {
    cwd: join(lab.cwd, 'src'), env: getGitEnv(process.env), timeout: 10000,
  }).status;

  writeFileSync(path, BEFORE);
  assert.equal(land(), 1);
  assert.equal(readFileSync(path, 'utf8'), BEFORE);
  writeFileSync(join(lab.cwd, '.git/info/exclude'), name);
  assert.equal(land(), 1);
  assert.equal(readFileSync(path, 'utf8'), BEFORE);
  rmSync(path);
  symlinkSync('missing', path);
  assert.equal(land(), 1);
  assert.equal(readlinkSync(path), 'missing');
  rmSync(path);
  assert.equal(land(), 0);
  assert.equal(readFileSync(path, 'utf8'), AFTER);
});

test('refuses landing under an ignored file or link and keeps the parent', async (t) => {
  const lab = setup(t);
  const name = 'output/reports/report.txt';
  const parent = join(lab.cwd, 'output');
  const worker = fake((access) => {
    assert.equal(access.kind, 'folder');
    mkdirSync(join(access.cwd, 'output/reports'), { recursive: true });
    commitIn(access, [[name, AFTER]]);

    return 'DONE';
  });
  const reply = await launch(lab, start(lab, { paths: [name] }), worker.open);

  assert.equal(typeof reply.land, 'string');
  const land = () => spawnSync('sh', ['-c', String(reply.land)], {
    cwd: lab.cwd, env: getGitEnv(process.env), timeout: 10000,
  }).status;

  writeFileSync(join(lab.cwd, '.git/info/exclude'), 'output\n');
  writeFileSync(parent, BEFORE);
  assert.equal(land(), 1);
  assert.equal(readFileSync(parent, 'utf8'), BEFORE);
  rmSync(parent);
  symlinkSync('src', parent);
  assert.equal(land(), 1);
  assert.equal(readlinkSync(parent), 'src');
  rmSync(parent);
  assert.equal(land(), 0);
  assert.equal(readFileSync(join(lab.cwd, name), 'utf8'), AFTER);
});

test('refuses replay after the main checkout renames a destination', async (t) => {
  const lab = setup(t);
  const worker = fake((access) => {
    commitIn(access, [['src/words.ts', AFTER]]);
    runGit(['mv', 'src/words.ts', 'src/moved.ts'], lab.cwd);
    runGit(['commit', '-qm', 'refactor(project): rename words'], lab.cwd);

    return 'DONE';
  });
  const reply = await launch(lab, start(lab, {}), worker.open);
  const run = spawnSync('sh', ['-c', String(reply.land)], {
    cwd: lab.cwd, env: getGitEnv(process.env), timeout: 10000,
  });

  assert.equal(run.status, 1);
  assert.equal(readFileSync(join(lab.cwd, 'src/moved.ts'), 'utf8'), BEFORE);
  assert.equal(runGit(['status', '--porcelain'], lab.cwd), '');
});

test('commits a builder\'s work in its folder, which the landing command applies', async (t) => {
  const lab = setup(t);
  const worker = fake((access) => {
    commitIn(access, [['src/words.ts', 'export {};\n']]);
    commitIn(access, [['src/words.ts', AFTER]]);

    return 'DONE\nCommitted the words.';
  });
  const result = await launch(lab, start(lab, {}), worker.open);

  assert.equal(result.state, 'completed');
  assert.equal(result.verdict, 'COMMITTED');
  assert.equal(readFileSync(join(lab.cwd, 'src/words.ts'), 'utf8'), BEFORE);
  assert.ok(typeof result.land === 'string');
  writeFileSync(join(lab.cwd, 'unrelated'), 'other');
  runGit(['add', 'unrelated'], lab.cwd);
  const run = spawnSync('sh', ['-c', result.land], {
    cwd: lab.cwd, env: getGitEnv(process.env), timeout: 10000,
  });

  assert.equal(run.status, 0);
  assert.equal(readFileSync(join(lab.cwd, 'src/words.ts'), 'utf8'), AFTER);
});

// Runs a job's landing command in the main checkout, as the session does.
function landReply(lab: Lab, reply: Fields) {
  return spawnSync('sh', ['-c', String(reply.land)], {
    cwd: lab.cwd, encoding: 'utf8', env: getGitEnv(process.env), timeout: 10000,
  });
}

function committing(): Fake {
  return fake((access) => {
    commitIn(access, [['src/words.ts', AFTER]]);

    return 'DONE';
  });
}

test('refuses to land on another branch than the one the job started on', async (t) => {
  const lab = setup(t);

  runGit(['switch', '-qc', 'feat/started'], lab.cwd);

  const reply = await launch(lab, start(lab, {}), committing().open);

  runGit(['switch', '-qc', 'feat/other'], lab.cwd);

  const run = landReply(lab, reply);

  assert.equal(run.status, 1);
  assert.match(run.stderr, /feat\/started/);
  assert.equal(runGit(['status', '--porcelain'], lab.cwd), '');
});

test('lands once the checkout is back on the branch the job started on', async (t) => {
  const lab = setup(t);

  runGit(['switch', '-qc', 'feat/started'], lab.cwd);

  const reply = await launch(lab, start(lab, {}), committing().open);

  runGit(['switch', '-qc', 'feat/other'], lab.cwd);
  runGit(['switch', '-q', 'feat/started'], lab.cwd);

  assert.equal(landReply(lab, reply).status, 0);
  assert.equal(readFileSync(join(lab.cwd, 'src/words.ts'), 'utf8'), AFTER);
});

test('refuses to land on a branch a job that started on a detached HEAD', async (t) => {
  const lab = setup(t);

  runGit(['switch', '-q', '--detach'], lab.cwd);

  const reply = await launch(lab, start(lab, {}), committing().open);

  runGit(['switch', '-qc', 'feat/other'], lab.cwd);

  const run = landReply(lab, reply);

  assert.equal(run.status, 1);
  assert.match(run.stderr, /a detached HEAD/);
});

test('lands on another branch once the command names that branch', async (t) => {
  const lab = setup(t);

  runGit(['switch', '-qc', 'feat/started'], lab.cwd);

  const reply = await launch(lab, start(lab, {}), committing().open);
  const retargeted = String(reply.land)
    .replace("onto='refs/heads/feat/started'", 'onto=$(git symbolic-ref HEAD)');

  runGit(['switch', '-qc', 'feat/other'], lab.cwd);

  assert.equal(landReply(lab, { land: retargeted }).status, 0);
  assert.equal(readFileSync(join(lab.cwd, 'src/words.ts'), 'utf8'), AFTER);
});

test('lands on a branch whose name holds a quote', async (t) => {
  const lab = setup(t);

  runGit(['switch', '-qc', "feat/it's"], lab.cwd);

  const reply = await launch(lab, start(lab, {}), committing().open);

  assert.equal(landReply(lab, reply).status, 0);
  assert.equal(readFileSync(join(lab.cwd, 'src/words.ts'), 'utf8'), AFTER);
});

test('lands a job that started on a detached HEAD', async (t) => {
  const lab = setup(t);

  runGit(['switch', '-q', '--detach'], lab.cwd);

  const reply = await launch(lab, start(lab, {}), committing().open);

  assert.equal(landReply(lab, reply).status, 0);
  assert.equal(readFileSync(join(lab.cwd, 'src/words.ts'), 'utf8'), AFTER);
});

function refusedRange(lab: Lab, reply: Fields, diagnosis: RegExp): void {
  assert.equal(reply.state, 'failed');
  assert.equal(reply.verdict, undefined);
  assert.equal(reply.land, undefined);
  assert.match(String(reply.text), diagnosis);
  assert.ok(existsSync(folderOf(lab, reply.id)));
  assert.ok(hasRef(lab, reply.id));
}

test('refuses a change outside the named paths even when a later commit undoes it', async (t) => {
  const lab = setup(t);
  const worker = fake((access) => {
    assert.equal(access.kind, 'folder');
    commitIn(access, [['src/other.ts', AFTER]]);
    runGit(['rm', '-q', 'src/other.ts'], access.cwd);
    commitIn(access, [['src/words.ts', AFTER]]);

    return 'DONE';
  });

  refusedRange(lab, await launch(lab, start(lab, {}), worker.open),
    /^Changed outside the named paths: src\/other\.ts$/m);
});

test('refuses a worker that replaced the base with its own root commit', async (t) => {
  const lab = setup(t);
  const worker = fake((access) => {
    const folder = writeIn(access, [['src/words.ts', AFTER]]);

    runGit(['commit', '--amend', '-qam', 'feat(project): replace the base'], folder.cwd);

    return 'DONE';
  });

  refusedRange(lab, await launch(lab, start(lab, {}), worker.open), /does not descend/);
});

test('refuses a merge even when every path is named', async (t) => {
  const lab = setup(t);
  const worker = fake((access) => {
    assert.equal(access.kind, 'folder');
    commitIn(access, [['src/words.ts', AFTER]]);
    const merge = runGit(['commit-tree', 'HEAD^{tree}', '-p', 'HEAD^', '-p', 'HEAD',
      '-m', 'Merge the worker change'], access.cwd).trim();

    runGit(['update-ref', 'HEAD', merge], access.cwd);

    return 'DONE';
  });

  refusedRange(lab, await launch(lab, start(lab, {}), worker.open), /merge commit/);
});

test('stays in the folder when a sibling disappears during the start', async (t) => {
  const lab = setup(t);
  const sibling = folderOf(lab, 'sibling');

  mkdirSync(sibling, { recursive: true });
  const worker = proposing((access) => {
    assert.equal(access.kind, 'folder');
    rmSync(sibling, { recursive: true });
    verifyAccess({ cwd: access.cwd, approvalPolicy: 'never', sandbox: {
      type: 'workspaceWrite', writableRoots: [...access.roots, access.tmp],
      networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true,
    } }, access, 'darwin');
    assert.deepEqual(access.siblings, [sibling]);

    return 'PARTIAL';
  });
  const reply = await launch(lab, start(lab, {}), worker.open);

  assert.deepEqual(worker.seen, ['folder']);
  assert.equal(reply.verdict, 'PARTIAL');
});

test('gives the worker its tree by its on-disk path and keeps the main checkout', async (t) => {
  const lab = setup(t);
  const given: Access[] = [];
  const worker = fake((access) => {
    given.push(access);

    return 'BLOCKED\nNothing to change.';
  });
  const result = await launch(lab, start(lab, {}), worker.open);
  const [access] = given;

  assert.ok(access?.kind === 'folder');
  assert.equal(access.cwd, join(realpathSync.native(join(lab.root, 'orchestra', 'workers')),
    String(result.id), 'tree'));
  assert.ok(access.kept.includes(lab.cwd));
  assert.ok(access.kept.includes(join(lab.cwd, '.git')));
});

test('keeps the word of a builder\'s PARTIAL return and leaves no folder', async (t) => {
  const lab = setup(t);
  const result = await launch(lab, start(lab, {}), fake(() => 'PARTIAL\nHalf done.').open);

  assert.equal(result.verdict, 'PARTIAL');
  assert.equal(existsSync(folderOf(lab, result.id)), false);
  assert.equal(snapshot(join(lab.root, 'orchestra')).jobs[0]?.folder, undefined);
  assert.equal(hasRef(lab, result.id), false);
});

test('fails a builder whose commit changes a path it was not given', async (t) => {
  const lab = setup(t);
  const worker = fake((access) => {
    commitIn(access, [['src/words.ts', AFTER], ['src/other.ts', AFTER]]);

    return 'DONE\nCommitted.';
  });
  const result = await launch(lab, start(lab, {}), worker.open);

  assert.equal(result.state, 'failed');
  assert.match(String(result.text), /^Changed outside the named paths: src\/other\.ts$/m);
  assert.match(String(result.text), new RegExp(`^Kept the folder ${ folderOf(lab, result.id) }$`,
    'm'));
  assert.equal(existsSync(join(folderOf(lab, result.id), 'tree', 'src', 'other.ts')), true);
});

test('fails a PARTIAL builder whose commit changes a path it was not given', async (t) => {
  const lab = setup(t);
  const worker = fake((access) => {
    commitIn(access, [['src/other.ts', AFTER]]);

    return 'PARTIAL\nHalf done.';
  });
  const result = await launch(lab, start(lab, {}), worker.open);

  assert.equal(result.state, 'failed');
  assert.equal(result.land, undefined);
  assert.match(String(result.text), /^Changed outside the named paths: src\/other\.ts$/m);
  assert.equal(existsSync(folderOf(lab, result.id)), true);
});

test('refuses an edit after committing a file ignored in the main checkout', async (t) => {
  const lab = setup(t);

  writeFileSync(join(lab.cwd, '.gitignore'), 'new.ts\n');
  const worker = fake((access) => {
    commitIn(access, [['new.ts', BEFORE]]);
    writeIn(access, [['new.ts', AFTER]]);

    return 'DONE';
  });

  refusedRange(lab, await launch(lab, start(lab, { paths: ['new.ts'] }), worker.open),
    /^Left uncommitted: new\.ts$/m);
});

test('refuses a builder with staged work even when the main checkout ignores it', async (t) => {
  const lab = setup(t);

  writeFileSync(join(lab.cwd, '.gitignore'), 'staged.txt\n');
  const worker = fake((access) => {
    commitIn(access, [['src/words.ts', AFTER]]);
    const folder = writeIn(access, [['staged.txt', 'kept\n']]);

    runGit(['add', 'staged.txt'], folder.cwd);
    rmSync(join(folder.cwd, 'staged.txt'));

    return 'DONE';
  });

  refusedRange(lab, await launch(lab, start(lab, {}), worker.open),
    /^Left uncommitted: staged\.txt$/m);
});

test('refuses an empty runner commit and gives no landing command', async (t) => {
  const lab = setup(t);
  const worker = fake((access) => {
    assert.equal(access.kind, 'folder');
    runGit(['commit', '--allow-empty', '-qm', 'test(project): add an empty commit'], access.cwd);

    return 'DONE\nexit: 0';
  });
  const request = start(lab, { role: 'runner', command: 'node --version', paths: undefined });

  refusedRange(lab, await launch(lab, request, worker.open), /Runner made a commit/);
});

test('fails a runner that commits and names no landing command', async (t) => {
  const lab = setup(t);
  const worker = fake((access) => {
    commitIn(access, [['src/words.ts', AFTER]]);

    return 'DONE\nexit: 0';
  });
  const request = start(lab, { role: 'runner', command: 'node --version', paths: undefined });
  const result = await launch(lab, request, worker.open);

  assert.equal(result.state, 'failed');
  assert.equal(result.land, undefined);
  assert.match(String(result.text), /^Changed outside the named paths: src\/words\.ts$/m);
});

test('keeps a cancelled job\'s folder that holds a changed file and names it', async (t) => {
  const lab = setup(t);
  const jobs: Jobs = new Map();
  const worker = fake((access) => {
    writeIn(access, [['src/words.ts', AFTER]]);

    return undefined;
  });
  const { id } = await dispatch(start(lab, {}), jobs, worker.open);

  while (worker.seen.length === 0) {
    await wait(10);
  }

  await dispatch(ask(lab, 'cancel', String(id)), jobs);

  while (jobs.has(String(id))) {
    await wait(10);
  }

  const result = await dispatch(ask(lab, 'result', String(id)), jobs);

  assert.equal(result.state, 'cancelled');
  assert.match(String(result.text), /^Uncommitted: src\/words\.ts$/m);
  assert.match(String(result.text), new RegExp(`^Kept the folder ${ folderOf(lab, id) }$`, 'm'));
  assert.equal(existsSync(folderOf(lab, id)), true);
});

test('keeps a failed job\'s folder that holds a commit and names it', async (t) => {
  const lab = setup(t);
  const worker = fake((access) => {
    commitIn(access, [['src/words.ts', AFTER]]);

    return 'Committed, with no status word.';
  });
  const result = await launch(lab, start(lab, {}), worker.open);

  assert.equal(result.state, 'failed');
  assert.match(String(result.text), /^Incomplete answer/);
  assert.match(String(result.text), /^Commits over [0-9a-f]{40}: 1$/m);
  assert.equal(existsSync(folderOf(lab, result.id)), true);
  assert.equal(hasRef(lab, result.id), true);
});

test('takes a file the main checkout ignores as no leftover and names it', async (t) => {
  const lab = setup(t);

  writeFileSync(join(lab.cwd, '.gitignore'), 'dist/\n');
  runGit(['add', '.gitignore'], lab.cwd);
  runGit(['commit', '-qm', 'chore(project): ignore the build output'], lab.cwd);
  const worker = fake((access) => {
    commitIn(access, [['src/words.ts', AFTER]]);
    mkdirSync(join(writeIn(access, []).cwd, 'dist'));
    writeIn(access, [['dist/words.js', AFTER]]);

    return 'DONE\nCommitted and built.';
  });
  const result = await launch(lab, start(lab, {}), worker.open);

  assert.equal(result.verdict, 'COMMITTED');
  assert.match(String(result.text), /^Ignored by the main checkout and not taken: dist\/words\.js$/m);
});

// The names pass the 1 MiB Node keeps of a command's output by default.
test('takes thousands of files the main checkout ignores as no leftover', async (t) => {
  const lab = setup(t);
  const long = 'x'.repeat(200);
  const names = Array(6000).keys()
    .map((index) => `dist/${ String(index).padStart(4, '0') }${ long }`).toArray();

  writeFileSync(join(lab.cwd, '.gitignore'), 'dist/\n');
  runGit(['add', '.gitignore'], lab.cwd);
  runGit(['commit', '-qm', 'chore(project): ignore the build output'], lab.cwd);
  const worker = fake((access) => {
    commitIn(access, [['src/words.ts', AFTER]]);
    mkdirSync(join(writeIn(access, []).cwd, 'dist'));
    writeIn(access, names.map((name) => [name, ''] as const));

    return 'DONE\nCommitted and built.';
  });
  const result = await launch(lab, start(lab, {}), worker.open);

  assert.equal(result.verdict, 'COMMITTED');
  assert.match(String(result.text),
    /^Ignored by the main checkout and not taken: dist\/0000x+, .* and 5990 more$/m);
});

test('counts a file that only the worker\'s own ignore rule covers as left', async (t) => {
  const lab = setup(t);
  const worker = fake((access) => {
    const folder = writeIn(access, [['build.log', 'built\n']]);

    commitIn(access, [['src/words.ts', AFTER]]);
    mkdirSync(join(folder.roots[0] ?? '', 'info'), { recursive: true });
    writeFileSync(join(folder.roots[0] ?? '', 'info', 'exclude'), 'build.log\n');

    return 'DONE\nCommitted.';
  });
  const result = await launch(lab, start(lab, {}), worker.open);

  assert.equal(result.state, 'failed');
  assert.match(String(result.text), /^Left uncommitted: build\.log$/m);
});

test('keeps the folder of a worker that deleted its branch and says so', async (t) => {
  const lab = setup(t);
  const worker = fake((access) => {
    commitIn(access, [['src/words.ts', AFTER]]);
    const folder = writeIn(access, []);
    const branch = runGit(['branch', '--show-current'], folder.cwd).trim();

    runGit(['checkout', '-q', '--detach'], folder.cwd);
    runGit(['branch', '-qD', branch], folder.cwd);

    return 'DONE\nCommitted.';
  });
  const result = await launch(lab, start(lab, {}), worker.open);

  assert.equal(result.state, 'failed');
  assert.match(String(result.text), new RegExp(`^Cannot read the work in ${
    folderOf(lab, result.id) }: git fetch failed`, 'm'));
  assert.equal(existsSync(folderOf(lab, result.id)), true);
});

test('runs a runner in a folder it leaves empty and names the commit it ran', async (t) => {
  const lab = setup(t);
  const head = runGit(['rev-parse', 'HEAD'], lab.cwd).trim();
  const request = start(lab, { role: 'runner', command: 'node --version', paths: undefined });
  const result = await launch(lab, request, fake(() => 'DONE\nexit: 0').open);

  assert.equal(result.verdict, 'DONE');
  assert.match(String(result.text), new RegExp(`^Ran at commit ${ head }$`, 'm'));
  assert.equal(result.folder, undefined);
  assert.equal(existsSync(folderOf(lab, result.id)), false);
  assert.equal(hasRef(lab, result.id), false);
});

function changedPolicy(access: Access): string {
  assert.equal(access.kind, 'folder');
  verifyAccess({ cwd: access.cwd, approvalPolicy: 'on-request', sandbox: {
    type: 'workspaceWrite', writableRoots: [...access.roots, access.tmp],
    networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true,
  } }, access, 'darwin');

  return 'DONE';
}

test('falls back to a proposal when the builder can request approval', async (t) => {
  const lab = setup(t);
  const worker = proposing(changedPolicy);
  const reply = await launch(lab, start(lab, {}), worker.open);

  assert.deepEqual(worker.seen, ['folder', 'read-only']);
  assert.equal(reply.verdict, 'PROPOSAL');
});

test('returns the parent check when the runner can request approval', async (t) => {
  const lab = setup(t);
  const request = start(lab, { role: 'runner', command: 'node --version', paths: undefined });
  const reply = await launch(lab, request, fake(changedPolicy).open);

  assert.equal(reply.state, 'failed');
  assert.match(String(reply.text), /\$orchestra:status run -- node --version/);
});

test('falls back before starting a worker when checkout converts line endings', async (t) => {
  const lab = setup(t);

  writeFileSync(join(lab.cwd, '.gitattributes'), 'other.txt text eol=crlf\n');
  writeFileSync(join(lab.cwd, 'other.txt'), 'line\n');
  runGit(['add', '.gitattributes', 'other.txt'], lab.cwd);
  runGit(['commit', '-qm', 'test(project): add line ending conversion'], lab.cwd);
  const worker = proposing(() => 'DONE');
  const reply = await launch(lab, start(lab, {}), worker.open);

  assert.deepEqual(worker.seen, ['read-only']);
  assert.equal(reply.verdict, 'PROPOSAL');
  assert.equal(existsSync(folderOf(lab, reply.id)), false);
});

test('falls back to a proposal when the start reply has network on', async (t) => {
  const lab = setup(t);
  const worker = proposing((access) => {
    assert.equal(access.kind, 'folder');
    verifyAccess({ cwd: access.cwd, approvalPolicy: 'never', sandbox: {
      type: 'workspaceWrite', writableRoots: [...access.roots, access.tmp],
      networkAccess: true, excludeTmpdirEnvVar: true, excludeSlashTmp: true,
    } }, access, 'darwin');

    return 'DONE';
  });
  const result = await launch(lab, start(lab, {}), worker.open);

  assert.deepEqual(worker.seen, ['folder', 'read-only']);
  assert.equal(result.verdict, 'PROPOSAL');
  assert.equal(snapshot(join(lab.root, 'orchestra')).jobs[0]?.fallbackReason,
    'Isolation unverified: network');
  assert.equal(existsSync(folderOf(lab, result.id)), false);
  assert.equal(hasRef(lab, result.id), false);
});

test('falls back to a proposal when the base is no commit', async (t) => {
  const lab = setup(t);
  const worker = proposing(() => 'DONE');
  const result = await launch(lab, start(lab, { base: 'no-such-commit' }), worker.open);

  assert.equal(snapshot(join(lab.root, 'orchestra')).jobs[0]?.fallbackReason,
    'The base no-such-commit is not a commit');
  assert.deepEqual(worker.seen, ['read-only']);
  assert.equal(result.verdict, 'PROPOSAL');
  assert.equal(existsSync(folderOf(lab, result.id)), false);
});

test('falls back to a proposal when a named path differs from the base', async (t) => {
  const lab = setup(t);

  writeFileSync(join(lab.cwd, 'src/words.ts'), `${ BEFORE }// Not committed.\n`);
  const worker = proposing(() => 'DONE');
  const result = await launch(lab, start(lab, {}), worker.open);

  assert.deepEqual(worker.seen, ['read-only']);
  assert.equal(result.verdict, 'PROPOSAL');
  assert.equal(existsSync(folderOf(lab, result.id)), false);
});

test('falls back to a proposal on a platform other than macOS', async (t) => {
  const lab = setup(t);
  const { platform } = process;

  Object.defineProperty(process, 'platform', { value: 'linux' });
  t.after(() => {
    Object.defineProperty(process, 'platform', { value: platform });
  });
  const reading = proposing(() => 'DONE');
  const open: Open = (request, task, notify) => task.access?.kind === 'folder'
    ? openWorker(request, task, notify) : reading.open(request, task, notify);
  const result = await launch(lab, start(lab, {}), open);

  assert.deepEqual(reading.seen, ['read-only']);
  assert.equal(result.verdict, 'PROPOSAL');
  assert.equal(existsSync(folderOf(lab, result.id)), false);
  assert.equal(hasRef(lab, result.id), false);
});

test('falls back to a proposal under a read-only parent', async (t) => {
  const lab = setup(t);
  const worker = proposing(() => 'DONE');
  const result = await launch(lab, start(lab, {}, 'read-only'), worker.open);

  assert.deepEqual(worker.seen, ['read-only']);
  assert.equal(result.verdict, 'PROPOSAL');
  assert.equal(existsSync(folderOf(lab, result.id)), false);
});

test('returns the questions of a proposing worker with no patch beside them', async (t) => {
  const lab = setup(t);
  const asked = 'QUESTIONS\nWhich library parses the words?';
  const result = await launch(lab, start(lab, {}, 'read-only'), fake(() => asked).open);

  assert.equal(result.state, 'completed');
  assert.equal(result.verdict, 'QUESTIONS');
  assert.equal(result.text, asked);
  assert.equal('preview' in result, false);
});

test('keeps the patch after a proposing worker\'s questions apart, not to be applied',
  async (t) => {
    const lab = setup(t);
    const asked = 'QUESTIONS\nWhich library parses the words?';
    const worker = fake(() => `${ asked }\n\n${ PATCH }`);
    const result = await launch(lab, start(lab, {}, 'read-only'), worker.open);

    assert.equal(result.verdict, 'QUESTIONS');
    assert.equal(result.text, asked);
    assert.equal(result.preview, 'Do not apply this patch. Settle the questions, then start one '
      + `job for the whole part.\n${ PATCH }`);
  });

test('fails a proposing worker whose patch after its questions is broken', async (t) => {
  const lab = setup(t);
  const broken = PATCH.replace('\n*** End Patch', '');
  const worker = fake(() => `QUESTIONS\nWhich library parses the words?\n${ broken }`);
  const result = await launch(lab, start(lab, {}, 'read-only'), worker.open);

  assert.equal(result.state, 'failed');
  assert.match(String(result.text), /^Incomplete answer/);
});

test('leaves the return of a reader that asks and quotes a patch in one text', async (t) => {
  const lab = setup(t);
  const answer = `QUESTIONS\nWhich of these changes?\n${ PATCH }`;
  const result = await launch(lab, start(lab, { role: 'reader' }), fake(() => answer).open);

  assert.equal(result.verdict, 'QUESTIONS');
  assert.equal(result.text, answer);
});

test('fails a runner under a read-only parent with the parent\'s check to run', async (t) => {
  const lab = setup(t);
  const worker = fake(() => 'DONE\nexit: 0');
  const request = start(lab, { role: 'runner', command: 'node --version', paths: undefined },
    'read-only');
  const result = await launch(lab, request, worker.open);

  assert.deepEqual(worker.seen, []);
  assert.match(snapshot(join(lab.root, 'orchestra')).jobs[0]?.fallbackReason ?? '', /read-only/);
  assert.equal(result.state, 'failed');
  assert.equal(result.text, 'Isolation unverified. Run the check in the parent with '
    + '$orchestra:status run -- node --version');
});

test('proposes when only the executable bit changed', async (t) => {
  const lab = setup(t);
  const worker = proposing(() => 'DONE');

  chmodSync(join(lab.cwd, 'src/words.ts'), 0o755);
  const reply = await launch(lab, start(lab, {}), worker.open);

  assert.deepEqual(worker.seen, ['read-only']);
  assert.equal(reply.verdict, 'PROPOSAL');
});

test('returns a compound runner command as one parent check', async (t) => {
  const lab = setup(t);
  const command = "npm run build && npm test; echo 'ok' | cat";
  const request = start(lab, { role: 'runner', command, paths: undefined }, 'read-only');
  const reply = await launch(lab, request, fake(() => 'DONE').open);

  assert.equal(reply.text, 'Isolation unverified. Run the check in the parent with '
    + "$orchestra:status run -- sh -c 'npm run build && npm test; echo '\\''ok'\\'' | cat'");
});

test('omits the run claim when the runner cannot open', async (t) => {
  const lab = setup(t);
  const request = start(lab, { role: 'runner', command: 'node --version', paths: undefined });
  const reply = await launch(lab, request, () => Promise.reject(new Error('Model unavailable')));

  assert.equal(reply.state, 'failed');
  assert.equal(reply.text, 'Model unavailable');
});
