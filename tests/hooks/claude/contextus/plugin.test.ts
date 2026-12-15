import assert from 'node:assert/strict';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const PLUGIN = join(ROOT, 'plugins', 'contextus');

// The research gate is registered by orchestra, the plugin that holds the
// research writer, so the writer is never installed without its gate.
test('registers no contextus hook', () => {
  assert.equal(existsSync(join(PLUGIN, 'hooks', 'hooks.json')), false);
});

// An install copies only the plugin directory and copies a link to elsewhere
// in the repository as content, so the hooks reach the plugin through this.
test('links the plugin runtime to the repository hooks', () => {
  assert.equal(realpathSync(join(PLUGIN, 'runtime')), realpathSync(join(ROOT, 'hooks')));
});
