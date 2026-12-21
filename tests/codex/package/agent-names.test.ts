import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { manageNativeAgents } from '../../../hooks/codex/package/agents/native-agent.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';

test('names every generated agent after its Orchestra definition', (t) => {
  const profile = mkdtempSync(join(tmpdir(), 'yapus-agent-names-'));
  const directory = join(profile, 'agents');

  t.after(() => {
    rmSync(profile, { recursive: true, force: true });
  });
  const names = ['mcp-operator'].map((role) => {
    const path = join(SOURCE, 'plugins/orchestra/agents', `${ role }.md`);
    const definition = readFileSync(path, 'utf8');
    const [, header] = definition.split(/^---\r?$/m);
    const name = /^name: ([a-z][a-z-]*)$/m.exec(header ?? '')?.[1];

    assert.equal(name, role);

    return name;
  }).sort();

  assert.deepEqual(manageNativeAgents(profile, SOURCE, 'install'), []);
  const files = readdirSync(directory).sort();

  assert.deepEqual(files, names.map((name) => `orchestra_${ name }.toml`));
  assert.deepEqual(files.map((file) => {
    const definition = readFileSync(join(directory, file), 'utf8');

    return /^name = "([^"]+)"$/m.exec(definition)?.[1];
  }), names.map((name) => `orchestra:${ name }`));
});
