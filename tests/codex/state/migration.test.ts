import { continueWork } from '../../../hooks/shared/handoff/continue-work.ts';
import { searchSessions } from '../../../hooks/shared/handoff/search-sessions.ts';
import { getSessionPath } from '../../../hooks/shared/sessions/get-session-path.ts';
import { runGit } from '../../helpers/run-git.ts';
import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  getRecordDirectory,
} from '../../../hooks/claude/shared/decisions/store/get-record-directory.ts';
import { appendDecisionRow } from '../../../hooks/shared/decisions/append-decision-row.ts';
import { readDecisionRows } from '../../../hooks/shared/decisions/read-decision-rows.ts';
import { machineRoot } from '../../../hooks/shared/history/machine-root.ts';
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

test('does not replace old writer changes on rollback', (t) => {
  const { state, target } = source(t);
  const active = activate(target, preview(target).digest);

  writeFileSync(join(state, 'launch-limit'), '7');
  assert.throws(() => {
    rollback(target, active.id);
  }, /changed/);
  assert.equal(readFileSync(join(state, 'launch-limit'), 'utf8'), '7');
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
