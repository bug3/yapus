import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync, existsSync, readFileSync, mkdirSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { Lab } from './make-lab.ts';

const OPENAI = 'com.openai';
const SCHEMA = '$schema';

export const RULE = readFileSync(join(import.meta.dirname, '../../../standards/TYPESCRIPT.md'),
  'utf8').split('\n').find((line) => line.startsWith('## TS-3.')) ?? '';

export function installProbe(lab: Lab): void {
  const market = join(lab.root, 'market');
  const plugins = ['alpha', 'beta'].map((name) => ({
    name, source: { source: 'local', path: `./${ name }` },
  }));
  const hooks = Object.fromEntries([
    'SessionStart', 'UserPromptSubmit', 'SubagentStart', 'PreToolUse', 'PostToolUse',
    'PreModelRequest', 'Stop',
  ].map((event) => [event, [{ hooks: [{
    type: 'command', command: 'node "${PLUGIN_ROOT}/probe.ts"', timeout: 5,
  }] }]]));

  mkdirSync(join(market, '.agents/plugins'), { recursive: true });
  writeFileSync(join(market, '.agents/plugins/marketplace.json'), JSON.stringify({
    name: 'lab', plugins,
  }));
  mkdirSync(join(market, 'common'));

  for (const { name } of plugins) {
    const root = join(market, name);

    mkdirSync(root);
    symlinkSync('../common', join(root, 'runtime'));
    writeFileSync(join(root, 'plugin.json'), JSON.stringify({
      name, version: '1.0.0', description: 'fixture',
      dependencies: name === 'beta' ? ['alpha'] : [],
      [SCHEMA]: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
      extensions: { [OPENAI]: { hooks: './hooks.json' } },
    }));
    writeFileSync(join(root, 'hooks.json'), JSON.stringify({ hooks }));
    copyFileSync(join(import.meta.dirname, 'probe/main.ts'), join(root, 'probe.ts'));
    copyFileSync(join(import.meta.dirname, 'bridge/main.ts'), join(root, 'bridge.ts'));
    writeFileSync(join(root, 'rule'), RULE);
    writeFileSync(join(root, 'mcp.json'), JSON.stringify({
      [SCHEMA]: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
      mcpServers: { labtool: { type: 'stdio', command: 'node', args: ['./bridge.ts'] } },
    }));
  }

  const invoke = (args: readonly string[]) => execFileSync(lab.cli, args, {
    cwd: lab.cwd, env: lab.env, timeout: 10000, encoding: 'utf8',
  });

  assert.match(invoke(['--version']), /^codex-cli 0\.178\.0(?:-alpha\.5)?\s*$/);
  invoke(['plugin', 'marketplace', 'add', market]);
  invoke(['plugin', 'add', 'beta@lab']);

  const cache = join(lab.codex, 'plugins/cache/lab');

  assert.ok(existsSync(join(cache, 'beta/1.0.0/plugin.json')));
  assert.equal(existsSync(join(cache, 'alpha')), false);
  assert.equal(existsSync(join(cache, 'beta/1.0.0/runtime')), false);
}
