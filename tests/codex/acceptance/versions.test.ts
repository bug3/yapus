import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';
import { runGit } from '../../helpers/run-git.ts';
import { packageVersions, withoutBump } from './package-versions.ts';

test('builds the commit trees and requires version increases for changed Codex packages', (t) => {
  const base = process.env.YAPUS_VERSIONS_BASE ?? runGit(['merge-base', 'main', 'HEAD'], SOURCE)
    .trim();
  const before = packageVersions(makeTempDir(t), base);
  const current = packageVersions(makeTempDir(t), 'HEAD');

  assert.equal(current.filter((build) => build.digest !== '').length, 5);
  assert.deepEqual(withoutBump(before, current), []);
});

test('rejects a changed package with an unchanged version or downgrade', () => {
  const same = { name: 'ordo', digest: 'first', version: '1.9.1' };
  const changed = { ...same, digest: 'next' };

  assert.deepEqual(withoutBump([same], [changed]), ['ordo']);
  assert.deepEqual(withoutBump([same], [{ ...changed, version: '1.8.9' }]), ['ordo']);
  assert.deepEqual(withoutBump([same], [{ ...changed, version: '1.10.0' }]), []);
  assert.deepEqual(withoutBump([same], [same]), []);
});
