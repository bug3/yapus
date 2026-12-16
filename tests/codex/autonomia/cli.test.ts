import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runGit } from '../../helpers/run-git.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';

test('installed Autonomia refuses unproven billing and permissions before a restore point',
  live, async (t) => {
    const lab = makeLab(t);
    const probe = await runScenario(lab, ['finish'], {
      prompt: '/afk --hours 1 do the work',
      install: () => installYapus(lab, 'autonomia'),
    });

    assert.match(probe.messages[0] ?? '', /Autonomia did not start/, probe.log.slice(-750));
    assert.equal(runGit(['for-each-ref', 'refs/yapus'], lab.cwd), '');
    assert.equal(existsSync(join(lab.cwd, '.git/yapus-codex-afk')), false);
    assert.equal(runGit(['diff', 'HEAD'], lab.cwd), '');
  });
