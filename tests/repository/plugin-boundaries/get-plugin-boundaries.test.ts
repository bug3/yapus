import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';
import { getPluginBoundaries } from './get-plugin-boundaries.ts';

const RUN = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh"';

interface FixturePlugin {
  readonly name: string;
  readonly dependencies?: readonly string[];
  readonly hooks?: unknown;
  // Files and directories below the plugin's directory; a name that ends in
  // a slash is a directory.
  readonly entries?: readonly string[];
  // The target of the runtime link, or undefined for no link.
  readonly runtime?: string;
}

test('reads each registration as a sorted row with its program and the rest after it', (t) => {
  const hooks = {
    hooks: {
      Stop: [{ hooks: [{ type: 'command', command: `${ RUN } claude/b || exit 0`, timeout: 5 }] }],
      PreToolUse: [
        {
          matcher: 'Write|Edit',
          hooks: [
            {
              type: 'command',
              if: 'Write(**/x/**)',
              command: `${ RUN } claude/a 2>/dev/null`,
              timeout: 10,
              onFailure: 'block',
            },
            { type: 'command', command: 'echo hi' },
          ],
        },
      ],
    },
  };
  const root = makeRepository(t, [{ name: 'a', hooks, runtime: '../../hooks' }]);

  assert.deepEqual(getPluginBoundaries(root).registrations, [
    ['a', 'PreToolUse', 'Write|Edit', '', '', '', '', 'echo hi'],
    ['a', 'PreToolUse', 'Write|Edit', 'Write(**/x/**)', 'claude/a', '10', 'block',
      ' 2>/dev/null'],
    ['a', 'Stop', '', '', 'claude/b', '5', '', ' || exit 0'],
  ]);
});

test('reads the shell step before the first run.sh as a ninth field of its row', (t) => {
  const step = 'p=$(cat; echo .); case "${p%.}" in *afk*) ;; *) exit 0 ;; esac; ';
  const command = `${ step }${ RUN } claude/a 2>>a.log || ${ RUN } claude/a 2>/dev/null || exit 0`;
  const hooks = { hooks: { Stop: [{ hooks: [{ type: 'command', command }] }] } };
  const root = makeRepository(t, [{ name: 'a', hooks, runtime: '../../hooks' }]);

  assert.deepEqual(getPluginBoundaries(root).registrations, [
    ['a', 'Stop', '', '', 'claude/a', '', '',
      ` 2>>a.log || ${ RUN } claude/a 2>/dev/null || exit 0`, step],
  ]);
});

test('ends the program where the shell ends its word, inside a group with a step', (t) => {
  const command = `{ [ -e x ] || exit 0; ${ RUN } claude/a; } 2>>a.log`;
  const hooks = { hooks: { Stop: [{ hooks: [{ type: 'command', command }] }] } };
  const root = makeRepository(t, [{ name: 'a', hooks, runtime: '../../hooks' }]);

  assert.deepEqual(getPluginBoundaries(root).registrations, [
    ['a', 'Stop', '', '', 'claude/a', '', '', '; } 2>>a.log', '{ [ -e x ] || exit 0; '],
  ]);
});

test('reads no registration of a plugin without hooks.json', (t) => {
  const root = makeRepository(t, [{ name: 'a', runtime: '../../hooks' }]);

  assert.deepEqual(getPluginBoundaries(root).registrations, []);
});

test('names each skill, agent and workflow by plugin, the same name in two plugins twice', (t) => {
  const root = makeRepository(t, [
    { name: 'b', entries: ['skills/upgrade/', 'agents/reader.md'], runtime: '../../hooks' },
    { name: 'a', entries: ['skills/upgrade/', 'workflows/dive.js'], runtime: '../../hooks' },
  ]);

  assert.deepEqual(getPluginBoundaries(root).components, [
    ['a', 'skills', 'upgrade'],
    ['a', 'workflows', 'dive'],
    ['b', 'agents', 'reader'],
    ['b', 'skills', 'upgrade'],
  ]);
});

test('names the plugins whose runtime is missing, a directory or another link', (t) => {
  const root = makeRepository(t, [
    { name: 'a', runtime: '../../hooks' },
    { name: 'b' },
    { name: 'c', entries: ['runtime/'] },
    { name: 'd', runtime: '../../other' },
  ]);

  assert.deepEqual(getPluginBoundaries(root).withoutRuntime, ['b', 'c', 'd']);
});

test('lists the plugins in the marketplace\'s order and their sorted dependencies', (t) => {
  const root = makeRepository(t, [
    { name: 'b', dependencies: ['c', 'a'], runtime: '../../hooks' },
    { name: 'a', runtime: '../../hooks' },
    { name: 'c', runtime: '../../hooks' },
  ]);
  const boundaries = getPluginBoundaries(root);

  assert.deepEqual(
    [boundaries.plugins, boundaries.dependencies, boundaries.cycle],
    [['b', 'a', 'c'], [['b', 'a'], ['b', 'c']], []],
  );
});

test('names a dependency cycle from its first plugin back to it', (t) => {
  const root = makeRepository(t, [
    { name: 'a', dependencies: ['b'], runtime: '../../hooks' },
    { name: 'b', dependencies: ['c'], runtime: '../../hooks' },
    { name: 'c', dependencies: ['b'], runtime: '../../hooks' },
  ]);

  assert.deepEqual(getPluginBoundaries(root).cycle, ['b', 'c', 'b']);
});

// A repository whose marketplace lists the plugins in order, each under
// plugins/<name> with its manifest.
function makeRepository(t: TestContext, plugins: readonly FixturePlugin[]): string {
  const root = makeTempDir(t);
  const entries = plugins.map(({ name }) => ({ name, source: `./plugins/${ name }` }));

  writeFile(join(root, '.claude-plugin', 'marketplace.json'), { plugins: entries });

  for (const plugin of plugins) {
    const directory = join(root, 'plugins', plugin.name);
    const manifest = plugin.dependencies === undefined
      ? { name: plugin.name }
      : { name: plugin.name, dependencies: plugin.dependencies };

    writeFile(join(directory, '.claude-plugin', 'plugin.json'), manifest);

    if (plugin.hooks !== undefined) {
      writeFile(join(directory, 'hooks', 'hooks.json'), plugin.hooks);
    }

    for (const entry of plugin.entries ?? []) {
      if (entry.endsWith('/')) {
        mkdirSync(join(directory, entry), { recursive: true });
      } else {
        writeFile(join(directory, entry), {});
      }
    }

    if (plugin.runtime !== undefined) {
      symlinkSync(plugin.runtime, join(directory, 'runtime'));
    }
  }

  return root;
}

function writeFile(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ JSON.stringify(value) }\n`);
}
