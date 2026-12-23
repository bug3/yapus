import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildMarket } from '../../../hooks/codex/package/build-market.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { codexRuntime } from '../../../hooks/shared/store/layout/machine-store.ts';
import { runGit } from '../../helpers/run-git.ts';
import { makeLab } from '../fixtures/make-lab.ts';

const PROGRAM = join(import.meta.dirname, '..', '..', '..', 'hooks', 'codex', 'orchestra',
  'commands', 'main.ts');

test('installed commands stay in the opening checkout even across linked worktrees', (t) => {
  const lab = makeLab(t);
  const env = { ...lab.env, CODEX_THREAD_ID: 'source' };
  const runtime = codexRuntime(env, 'source');
  const market = join(lab.root, 'market');
  const linked = join(lab.root, 'other');
  const cases = [
    ['autonomia', 'afk', 'status'],
    ['orchestra', 'status', 'run', '--', process.execPath, '--version'],
    ['memento', 'handoff', 'search', 'claude', 'unknown'],
    ['contextus', 'discussion', '2026-12/demo'],
  ] as const;

  buildMarket(market);
  runGit(['worktree', 'add', '-qb', 'feat/other', linked], lab.cwd);

  for (const [name] of cases) {
    writeRecord(join(runtime, name, 'active.json'), {
      format: 1, initial: lab.cwd, epoch: 'fresh', turn: 'current',
    });
  }

  for (const [name, ...args] of cases) {
    const program = join(market, 'plugins', name, 'hooks/codex', name, 'commands/main.ts');
    const run = (cwd: string) => spawnSync(process.execPath, [program, ...args], {
      cwd, env, encoding: 'utf8', timeout: 5000,
    });
    const wrong = run(linked);

    assert.equal(wrong.status, 2, name);
    assert.match(wrong.stderr, /worktree/i);
    const nested = run(join(lab.cwd, 'src'));

    if (name === 'memento') {
      assert.match(nested.stderr, /No matching Yapus session/);
    } else {
      assert.equal(nested.status, 0, nested.stderr);
    }
  }
});

test('fails a check whose program fails in the directory it is called from', (t) => {
  const lab = makeLab(t);
  const env = { ...lab.env, CODEX_THREAD_ID: 'source' };
  const nested = join(lab.cwd, 'src');

  writeRecord(join(codexRuntime(env, 'source'), 'orchestra', 'active.json'), {
    format: 1, initial: lab.cwd, epoch: 'fresh', turn: 'current',
  });
  // The same command passes in the directory the thread started in.
  writeFileSync(join(lab.cwd, 'check.cjs'), 'process.exit(0);\n');
  writeFileSync(join(nested, 'check.cjs'), 'process.exit(1);\n');

  const run = spawnSync(
    process.execPath, [PROGRAM, 'status', 'run', '--', process.execPath, 'check.cjs'],
    { cwd: nested, env, encoding: 'utf8', timeout: 5000 },
  );

  assert.equal(run.status, 2);
  assert.match(run.stdout, /"exit":1,/);
});
