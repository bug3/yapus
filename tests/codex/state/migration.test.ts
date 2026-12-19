import { continueWork } from '../../../hooks/shared/handoff/continue-work.ts';
import { searchSessions } from '../../../hooks/shared/handoff/search-sessions.ts';
import { getSessionPath } from '../../../hooks/shared/sessions/get-session-path.ts';
import { machineRoot } from '../../../hooks/shared/store/layout/machine-store.ts';
import { runGit } from '../../helpers/run-git.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, {
  existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, statSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  getRecordDirectory,
} from '../../../hooks/claude/shared/decisions/store/get-record-directory.ts';
import { appendDecisionRow } from '../../../hooks/shared/decisions/append-decision-row.ts';
import { readDecisionRows } from '../../../hooks/shared/decisions/read-decision-rows.ts';
import { activate, preview, rollback } from '../../../hooks/shared/history/activate.ts';
import { resolveStateDirectory } from '../../../hooks/shared/state/resolve-state-directory.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';

const ROW = {
  kind: 'typed', project: '/project', session: 'source', quote: 'this', choice: 'this',
  quoteTime: '2026-12-15T00:00:00Z', question: 'which',
} as const;

function source(t: TestContext) {
  const home = realpathSync(makeTempDir(t));
  const config = join(home, 'custom-claude');
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config };
  const legacy = join(config, '.yapus');
  const records = join(legacy, 'decisions');
  const state = join(legacy, 'state', 'inline');
  const target = { home, config, origin: 'inline' };

  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'launch-limit'), '4');
  appendDecisionRow(records, ROW, '2026-12-15T12:00:00Z');

  return { home, env, records, state, target };
}

const ACTIVATE = join(import.meta.dirname, '../../../hooks/shared/history/activate.ts');

// Rolls back in a process of its own and kills it at the rename that moves the
// given path, since nothing in a killed process undoes its moves.
const INTERRUPTED_ROLLBACK = `
  import fs from 'node:fs';
  import { syncBuiltinESMExports } from 'node:module';

  const [activate, moved, target, id] = process.argv.slice(1);
  const rename = fs.renameSync;

  fs.renameSync = (from, to) => {
    if (from === moved) {
      process.kill(process.pid, 'SIGKILL');
    }

    rename(from, to);
  };
  syncBuiltinESMExports();
  (await import(activate)).rollback(JSON.parse(target), id);
`;

// An active store whose rollback replaces the decisions with a longer file,
// adds a memory part the legacy store lacks and moves the state part last.
function activeStore(t: TestContext) {
  const { home, env, records, target } = source(t);
  const active = activate(target, preview(target).digest);
  const legacy = dirname(records);

  appendDecisionRow(join(active.root, 'decisions'), ROW, '2026-12-16T11:00:00Z');
  mkdirSync(join(active.root, 'memory'));
  writeFileSync(join(active.root, 'memory', 'note.md'), 'note');

  return { home, env, records, target, active, legacy };
}

// The same store after a rollback was killed with the decisions replaced, the
// memory part added and the state part not yet moved.
function interruptedStore(t: TestContext) {
  const store = activeStore(t);
  const { home, env, target, active, legacy } = store;
  const saved = join(target.config, `.yapus-before-${ active.id }`);
  const child = spawnSync(process.execPath, [
    '--input-type=module', '-e', INTERRUPTED_ROLLBACK, ACTIVATE, join(legacy, 'state'),
    JSON.stringify(target), active.id,
  ], { env, encoding: 'utf8', timeout: 10_000 });

  assert.equal(child.signal, 'SIGKILL', child.stderr);
  assert.deepEqual(readdirSync(saved), ['decisions']);
  assert.equal(existsSync(join(legacy, 'memory')), true);
  // The person removes an abandoned lock once its writer is shown gone.
  rmdirSync(join(home, '.yapus', 'write.lock'));

  return { ...store, saved };
}

test('preview reads only and both clients follow one activated and verified copy', (t) => {
  const { env, home, records, state, target } = source(t);
  const proposal = preview(target);

  assert.equal(getRecordDirectory(env), records);
  assert.equal(existsSync(join(home, '.yapus')), false);
  assert.equal(proposal.decisions, 1);
  assert.throws(() => activate(target, 'wrong'), /preview/);
  const active = activate(target, proposal.digest);
  const shared = join(active.root, 'decisions');

  assert.equal(machineRoot(home), active.root);
  assert.equal(getRecordDirectory(env), shared);
  assert.deepEqual(resolveStateDirectory('/plugin/memento-inline', env), {
    kind: 'resolved', path: join(active.root, 'state/inline'),
  });
  assert.equal(statSync(shared).mode & 0o777, 0o700);
  assert.equal(statSync(join(shared, '2026-12.jsonl')).mode & 0o777, 0o600);
  assert.equal(readDecisionRows(shared).rows[0]?.id, '2026-12:1');
  assert.equal(appendDecisionRow(shared, ROW, '2026-12-16T11:00:00Z'), '2026-12:2');
  assert.equal(readDecisionRows(records).rows.length, 1);
  assert.equal(readDecisionRows(join(active.backup, 'decisions')).rows.length, 1);
  writeFileSync(join(active.root, 'state/inline/launch-limit'), '1');

  rollback(target, active.id);
  assert.equal(getRecordDirectory(env), records);
  assert.equal(readFileSync(join(state, 'launch-limit'), 'utf8'), '1');
  assert.deepEqual(readDecisionRows(records).rows.map((row) => row.id),
    ['2026-12:1', '2026-12:2']);
});

test('refuses a changed source, an active AFK or a competing archive without switching',
  (t) => {
    const { home, env, records, state, target } = source(t);
    const plan = preview(target);

    writeFileSync(join(state, 'launch-limit'), '3');
    assert.throws(() => activate(target, plan.digest), /preview/);
    assert.equal(getRecordDirectory(env), records);
    const local = join(home, '.yapus', 'decisions');

    appendDecisionRow(local, { ...ROW, choice: 'different' }, '2026-12-15T12:00:00Z');
    assert.throws(() => preview(target), /conflict/);
    writeFileSync(join(state, 'afk-active'), 'running');
    assert.throws(() => preview(target), /active/);
    assert.equal(appendDecisionRow(records, ROW, '2026-12-17T01:02:03Z'), '2026-12:2');
  });

test('refuses a migration home reached through a symlink', (t) => {
  const { home, target } = source(t);
  const link = join(realpathSync(makeTempDir(t)), 'home');

  symlinkSync(home, link);
  assert.throws(() => preview({ ...target, home: link }), /Check absolute home/);
});

test('a configuration directory spelled with a trailing slash or a symlink reads the active store',
  (t) => {
    const { home, target } = source(t);
    const active = activate(target, preview(target).digest);
    const link = join(home, 'linked-claude');
    const absent = join(home, 'absent-claude');

    symlinkSync(target.config, link);
    assert.equal(machineRoot(home, `${ target.config }/`), active.root,
      'a trailing slash reads the legacy store');
    assert.equal(machineRoot(home, link), active.root, 'a symlink reads the legacy store');
    assert.equal(machineRoot(home, absent), join(absent, '.yapus'));
  });

test('a rollback names the path check for a home or configuration that is not its real path',
  (t) => {
    const { home, target } = source(t);
    const active = activate(target, preview(target).digest);
    const link = join(realpathSync(makeTempDir(t)), 'home');

    symlinkSync(home, link);
    assert.throws(() => {
      rollback({ ...target, config: `${ target.config }/` }, active.id);
    }, /Check absolute home, configuration directory/);
    assert.throws(() => {
      rollback({ ...target, home: link }, active.id);
    }, /Check absolute home, configuration directory/);
  });

test('a preview lists the Codex settings that an origin other than yapus leaves unread', (t) => {
  const { home, target } = source(t);
  const settings = join(home, '.yapus', 'state', 'yapus');

  mkdirSync(settings, { recursive: true });
  writeFileSync(join(settings, 'codex-roles.json'), '{}');
  writeFileSync(join(settings, 'launch-limit'), '2');
  assert.deepEqual(preview(target).inactive,
    ['state/yapus/codex-roles.json', 'state/yapus/launch-limit']);
  assert.deepEqual(preview({ ...target, origin: 'yapus' }).inactive, []);
});

test('does not replace old writer changes on rollback', (t) => {
  const { state, target } = source(t);
  const active = activate(target, preview(target).digest);

  writeFileSync(join(state, 'launch-limit'), '7');
  assert.throws(() => {
    rollback(target, active.id);
  }, /changed/);
  assert.equal(readFileSync(join(state, 'launch-limit'), 'utf8'), '7');
});

test('a rollback whose move fails puts the legacy store back and its repeat passes', (t) => {
  const { home, records, target, active, legacy } = activeStore(t);
  const rename = fs.renameSync;

  t.mock.method(fs, 'renameSync', (...args: Parameters<typeof rename>) => {
    if (args[0] === join(legacy, 'state')) {
      throw Object.assign(new Error('EIO: i/o error, rename'), { code: 'EIO' });
    }

    rename(...args);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });

  assert.throws(() => {
    rollback(target, active.id);
  }, /EIO/);
  assert.equal(machineRoot(home), active.root);
  assert.equal(readDecisionRows(records).rows.length, 1, 'the replaced decisions stay');
  assert.equal(existsSync(join(legacy, 'memory')), false, 'the added memory part stays');
  assert.deepEqual(readdirSync(target.config), ['.yapus'], 'a directory of the rollback stays');
  t.mock.restoreAll();
  syncBuiltinESMExports();
  assert.doesNotThrow(() => {
    rollback(target, active.id);
  }, 'the repeat of a failed rollback refuses');
  assert.equal(readDecisionRows(records).rows.length, 2);
});

test('a rollback repeated after an interruption puts the legacy store back and then restores',
  (t) => {
    const { env, records, target, active, legacy, saved } = interruptedStore(t);

    assert.doesNotThrow(() => {
      rollback(target, active.id);
    }, 'the repeat of an interrupted rollback refuses');
    assert.equal(getRecordDirectory(env), records);
    assert.equal(readDecisionRows(records).rows.length, 2);
    assert.equal(readFileSync(join(legacy, 'memory', 'note.md'), 'utf8'), 'note');
    assert.equal(readDecisionRows(join(saved, 'decisions')).rows.length, 1);
    assert.deepEqual(readdirSync(saved).sort(), ['decisions', 'state']);
    assert.deepEqual(readdirSync(target.config).sort(),
      ['.yapus', `.yapus-before-${ active.id }`]);
  });

test('a rollback repeated after an interruption restores a row the shared store got since',
  (t) => {
    const { records, target, active } = interruptedStore(t);

    appendDecisionRow(join(active.root, 'decisions'), ROW, '2026-12-17T01:02:03Z');
    assert.doesNotThrow(() => {
      rollback(target, active.id);
    }, 'the repeat refuses after a write to the shared store');
    assert.equal(readDecisionRows(records).rows.length, 3);
  });

test('a rollback repeated after an interruption keeps a row written to the legacy store since',
  (t) => {
    const { home, records, target, active } = interruptedStore(t);

    appendDecisionRow(records, ROW, '2026-12-17T01:02:03Z');
    assert.throws(() => {
      rollback(target, active.id);
    }, /changed legacy store/);
    assert.equal(readDecisionRows(records).rows.length, 3, 'the row written since is lost');
    assert.equal(machineRoot(home), active.root);
  });

test('a rollback lists the files written while active, which the store under home lacks', (t) => {
  const { home, target } = source(t);
  const local = join(home, '.yapus', 'decisions');

  appendDecisionRow(local, ROW, '2026-11-15T12:00:00Z');
  const active = activate(target, preview(target).digest);

  appendDecisionRow(join(active.root, 'decisions'), ROW, '2026-11-16T11:00:00Z');
  assert.deepEqual(rollback(target, active.id), { stale: ['decisions/2026-11.jsonl'] });
  assert.equal(readDecisionRows(local).rows.length, 1);
});

test('moving the decision archive leaves task ids and the remaining budget discoverable', (t) => {
  const { home, env, target } = source(t);
  const cwd = join(home, 'checkout');

  mkdirSync(cwd);
  runGit(['init', '-q'], cwd);
  runGit(['config', 'user.name', 'Test'], cwd);
  runGit(['config', 'user.email', 'test@example.invalid'], cwd);
  runGit(['commit', '--allow-empty', '-qm', 'test(project): add a fixture'], cwd);
  const file = getSessionPath(cwd, 'first', '2026-12-15T12:00:00Z');

  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ prompt: 'cache', time: '2026-12-15T12:00:00Z' }));
  const current = { cwd, env, session: 'first', client: 'claude', remaining: 1 } as const;

  continueWork(current, ['checkpoint', 'ttl', '1', 'ok', 'next']);
  const lookup = () => searchSessions(cwd, { id: 'first' }, env)[0]?.work;
  const old = lookup();

  assert.equal(old?.remaining, 1);
  const active = activate(target, preview(target).digest);

  assert.deepEqual(lookup(), old);
  rollback(target, active.id);
  assert.deepEqual(lookup(), old);
});
