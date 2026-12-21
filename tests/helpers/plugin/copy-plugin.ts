import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PLUGIN = join(import.meta.dirname, '..', '..', '..', 'plugins', 'ordo');

let sharedCopy: string | undefined;

// A copy of the plugin at root with its links followed: cp -RL resolves every
// link, as the plugin cache does; the copy must hold none, or a test could
// write through a link into the repository.
export function copyPlugin(root: string): void {
  const copyRun = spawnSync('cp', ['-RL', PLUGIN, root], { encoding: 'utf8' });

  assert.equal(copyRun.status, 0, copyRun.stderr);
  assert.deepEqual(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isSymbolicLink())
      .map((entry) => join(entry.parentPath, entry.name)),
    [],
  );
}

// The plugin copy the tests of one process share, made on first use and
// removed when the process exits. A test that changes its plugin copy takes
// one of its own from copyPlugin instead.
export function getPluginCopy(): string {
  sharedCopy ??= makeSharedCopy();

  return sharedCopy;
}

function makeSharedCopy(): string {
  const directory = mkdtempSync(join(tmpdir(), 'yapus-'));
  const root = join(directory, 'plugin');

  // Registered before the copy, so a copy that fails is removed too.
  process.on('exit', () => {
    rmSync(directory, { recursive: true, force: true });
  });
  copyPlugin(root);

  return root;
}
