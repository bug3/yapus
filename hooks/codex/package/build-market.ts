import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { getDigest } from './get-digest.ts';
import { copyRuntime } from './copy-runtime.ts';
import { entries, type Entry } from './entries.ts';
import { plugin, resolvePlugins } from './resolve-plugins.ts';

import { adaptAutonomia } from './entries/autonomia.ts';
import { writeSkills } from './write-skills.ts';

export const SEAL = 'yapus-build.json';

const OPENAI = 'com.openai';
const SCHEMA = '$schema';
const SCHEMAS = 'https://agent-plugins.org/schemas/1.0.0';
const SESSION = ['SessionStart', 'UserPromptSubmit', 'SessionEnd'] as const;

// The market Codex registers in a market directory; next/<uuid>/ and
// previous/<uuid>/ beside it are the program's own.
export function currentMarket(directory: string): string {
  return join(resolve(directory), 'current');
}

// Builds the market a market directory registers, refusing one that stands.
export function buildCurrent(directory: string): void {
  mkdirSync(resolve(directory), { recursive: true });
  buildMarket(currentMarket(directory));
}

export function buildMarket(directory: string): void {
  const output = resolve(directory);

  if (existsSync(output)) {
    throw new Error(`${ output } exists. Build into a new directory.`);
  }

  const staging = mkdtempSync(join(dirname(output), '.yapus-'));

  try {
    const plugins = resolvePlugins('yapus').map((name) => {
      buildPlugin(name, join(staging, 'plugins', name), entries(name));

      return { name, source: { source: 'local', path: `./plugins/${ name }` } };
    });

    writeJson(join(staging, '.agents/plugins/marketplace.json'), { name: 'yapus', plugins });
    writeJson(join(staging, SEAL), { format: 1, digest: getDigest(staging) });
    renameSync(staging, output);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

// The hooks.json table of a plugin: one command handler per event, with the entry's own
// timeout, failure policy and suffix where it gives them.
export function hookTable(entry: Entry): Record<string, unknown> {
  const command = `node "\${PLUGIN_ROOT}/${ entry.hook }"`;
  const events = new Set([...SESSION, ...entry.events]);
  const unknown = Object.keys(entry.handlers ?? {}).filter((event) => !events.has(event));

  if (unknown.length > 0) {
    throw new Error(`${ entry.hook } sets handlers for unregistered events: ${
      unknown.join(', ') }`);
  }

  return Object.fromEntries([...events].map((event) => {
    const { timeout, onFailure, suffix } = entry.handlers?.[event] ?? {};

    return [event, [{ hooks: [{
      type: 'command',
      command: suffix === undefined ? command : `${ command } ${ suffix }`,
      timeout: timeout ?? (event === 'SessionEnd' ? 3 : 10),
      ...onFailure === undefined ? {} : { onFailure },
      ...['SessionStart', 'SubagentStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse']
        .includes(event)
        ? { additionalContextLimit: 6000 } : {},
    }] }]];
  }));
}

function buildPlugin(name: string, root: string, entry: Entry): void {
  const manifest = plugin(name);
  const { version } = manifest;
  const dependencies = name === 'autonomia'
    ? resolvePlugins(name).filter((owner) => owner !== name) : manifest.dependencies;
  const hooks = hookTable(entry);

  writeJson(join(root, 'plugin.json'), {
    [SCHEMA]: `${ SCHEMAS }/plugin.schema.json`,
    name, version, description: `Yapus ${ name } for local Codex sessions`,
    extensions: { [OPENAI]: { hooks: './hooks.json' } },
  });
  writeJson(join(root, 'hooks.json'), { hooks });
  writeJson(join(root, 'yapus.json'), { name, version, dependencies, format: 1 });

  const sources = [entry.hook, ...entry.files];

  if (entry.server !== undefined) {
    const server = { type: 'stdio', command: 'node', args: [`./${ entry.server }`] };

    writeJson(join(root, 'mcp.json'), {
      [SCHEMA]: `${ SCHEMAS }/mcp.schema.json`, mcpServers: { [`yapus_${ name }`]: server },
    });
    sources.push(entry.server);
  }

  writeSkills(name, root, entry.skills ?? []);
  copyRuntime(root, sources);

  if (name === 'autonomia') {
    adaptAutonomia(root);
  }
}

function writeJson(path: string, content: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ JSON.stringify(content, undefined, 2) }\n`);
}
