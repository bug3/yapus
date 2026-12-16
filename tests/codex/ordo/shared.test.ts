import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { copyHooks } from '../../../hooks/ordo/machine/write-hooks.ts';
import { getVerdict } from '../../../hooks/shared/gh/get-verdict.ts';
import { makeLab } from '../fixtures/make-lab.ts';

test('uses the same installer for a private Git hook tree', (t) => {
  const lab = makeLab(t);
  const target = join(lab.root, 'hooks');

  copyHooks(join(SOURCE, 'hooks'), target);
  assert.equal(existsSync(join(target, 'git/commit-msg')), true);
  assert.equal(existsSync(join(target, 'git/reference-transaction')), true);
});

test('uses the shared gh action rules without executing a command', async (t) => {
  const lab = makeLab(t);
  const context = { home: lab.root, env: lab.env };

  assert.equal((await getVerdict('gh pr list', lab.cwd, context)).kind, 'pass');
  assert.equal((await getVerdict('gh pr create --title bad', lab.cwd, context)).kind, 'refuse');
});
