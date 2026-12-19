import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildMarket } from '../../../hooks/codex/package/build-market.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { runtimePath } from '../../../hooks/shared/store/layout/machine-store.ts';
import { runGit } from '../../helpers/run-git.ts';
import { makeLab } from '../fixtures/make-lab.ts';

test('installed commands stay in the opening checkout even across linked worktrees', (t) => {
  const lab = makeLab(t);
  const home = join(lab.root, 'home');
  const env = { ...lab.env, CODEX_THREAD_ID: 'source' };
  const runtime = runtimePath(home, 'source');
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
