import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { buildMarket, hookTable } from '../../../hooks/codex/package/build-market.ts';
import { resolvePlugins } from '../../../hooks/codex/package/resolve-plugins.ts';
import { readRecord } from '../../../hooks/shared/files/read-record.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';

const NAMES = ['ordo', 'memento', 'orchestra', 'contextus', 'autonomia'] as const;

// One build, which the tests only read.
const TEMP = mkdtempSync(join(tmpdir(), 'build-market-'));
const MARKET = join(TEMP, 'market');

after(() => {
  rmSync(TEMP, { recursive: true, force: true });
});
buildMarket(MARKET);

test('builds five closed plugin trees twice from the Claude version source', (t) => {
  const again = join(makeTempDir(t), 'market');

  buildMarket(again);

  assert.deepEqual(contents(MARKET), contents(again));
  assert.deepEqual(readdirSync(join(MARKET, 'plugins')).sort(), [...NAMES].sort());
  assert.ok(existsSync(join(MARKET, '.agents/plugins/marketplace.json')));
  assert.ok(NAMES.every((name) => hasVersion(join(MARKET, 'plugins', name), name)));
  assert.equal(existsSync(join(MARKET, 'plugins/ordo/hooks/claude')), false);
  assert.equal(existsSync(join(MARKET, 'plugins/memento/standards')), false);
  assert.throws(() => {
    buildMarket(MARKET);
  }, /exist/);
});

test('builds the marketplace and its five packages through npm run codex', (t) => {
  const root = makeTempDir(t);
  const market = join(root, 'marketplaces/codex');
  // The update notice off keeps npm off the network; a home and cache of its own keep npm's
  // files inside the test's directory.
  const result = spawnSync('npm', ['run', 'codex', '--', 'build', market], {
    cwd: join(import.meta.dirname, '../../..'),
    env: {
      PATH: process.env.PATH,
      HOME: join(root, 'home'),
      npm_config_cache: join(root, 'cache'),
      npm_config_update_notifier: 'false',
    },
    encoding: 'utf8',
    timeout: 60_000,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(market), ['current']);
  const current = join(market, 'current');
  const manifest = readFileSync(join(current, '.agents/plugins/marketplace.json'), 'utf8');

  assert.deepEqual(JSON.parse(manifest), {
    name: 'yapus',
    plugins: NAMES.map((name) => ({
      name, source: { source: 'local', path: `./plugins/${ name }` },
    })),
  });
  assert.deepEqual(readdirSync(join(current, 'plugins')).sort(), [...NAMES].sort());
  assert.ok(NAMES.every((name) => hasVersion(join(current, 'plugins', name), name)));
});

test('gives an event the timeout, failure policy and suffix its entry sets', () => {
  const command = 'node "${PLUGIN_ROOT}/hooks/x/main.ts"';
  const table = hookTable({
    hook: 'hooks/x/main.ts', events: ['PreToolUse', 'Stop'], files: [],
    handlers: {
      PreToolUse: { timeout: 60, onFailure: 'block', suffix: '|| exit 0' },
      Stop: { timeout: 3600 },
    },
  });

  assert.deepEqual(table.PreToolUse, [{ hooks: [{
    type: 'command', command: `${ command } || exit 0`, timeout: 60, onFailure: 'block',
    additionalContextLimit: 6000,
  }] }]);
  assert.deepEqual(table.Stop, [{ hooks: [{ type: 'command', command, timeout: 3600 }] }]);
  assert.deepEqual(table.SessionEnd, [{ hooks: [{ type: 'command', command, timeout: 3 }] }]);
  assert.deepEqual(table.UserPromptSubmit, [{ hooks: [{
    type: 'command', command, timeout: 10, additionalContextLimit: 6000,
  }] }]);
  assert.throws(() => hookTable({
    hook: 'hooks/x/main.ts', events: [], files: [], handlers: { Stop: { timeout: 1 } },
  }), /unregistered events: Stop/);
});

test('resolves dependencies once for an individual or the whole suite', () => {
  assert.deepEqual(resolvePlugins('ordo'), ['ordo']);
  assert.deepEqual(resolvePlugins('orchestra'), ['orchestra']);
  assert.deepEqual(resolvePlugins('memento'), ['memento']);
  assert.deepEqual(resolvePlugins('contextus'), ['orchestra', 'memento', 'contextus']);
  assert.deepEqual(resolvePlugins('autonomia'), [
    'orchestra', 'memento', 'contextus', 'autonomia',
  ]);
  assert.deepEqual(resolvePlugins('yapus'), NAMES);
  assert.throws(() => resolvePlugins('../x'), /unknown/);
});

function contents(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' }).sort().map((path) => {
    const file = join(root, path);
    const entry = lstatSync(file);

    assert.equal(entry.isSymbolicLink(), false);

    return JSON.stringify([path, entry.mode, entry.isFile() ? readFileSync(file, 'utf8') : '']);
  });
}

function hasVersion(directory: string, name: string): boolean {
  const source = join(import.meta.dirname, '../../../plugins', name, '.claude-plugin/plugin.json');
  const version = /"version": "([^"]+)"/.exec(readFileSync(source, 'utf8'))?.[1];

  return version !== undefined && readFileSync(join(directory, 'plugin.json'), 'utf8')
    .includes(`"version": "${ version }"`);
}

test('ships the unattended run programs and their assets in Autonomia', () => {
  const root = join(MARKET, 'plugins/autonomia/hooks');
  const programs = join(root, 'claude/autonomia/afk');

  assert.ok(existsSync(join(root, 'run.sh')));
  assert.ok(existsSync(join(root, 'node-check/main.ts')));
  assert.ok(existsSync(join(root, 'codex/autonomia/main.ts')));
  assert.ok(existsSync(join(root, 'codex/autonomia/commands/main.ts')));
  assert.ok(existsSync(join(root, 'codex/autonomia/afk/codex-note.md')));
  assert.ok(existsSync(join(programs, 'door/main.ts')));
  assert.ok(existsSync(join(programs, 'stop/main.ts')));
  assert.ok(existsSync(join(programs, 'prompt/main.ts')));
  assert.ok(existsSync(join(programs, 'command/main.ts')));
  assert.ok(existsSync(join(programs, 'recall/main.ts')));
  assert.ok(existsSync(join(programs, 'record/main.ts')));
  assert.ok(existsSync(join(programs, 'finish/main.ts')));
  assert.ok(existsSync(join(programs, 'command/run.md')));
  assert.ok(existsSync(join(programs, 'recall/pointer.md')));
  assert.ok(existsSync(join(programs, 'door/shell-step.sh')));
});

test('ships the folder briefs of the Codex workers in Orchestra', () => {
  const folder = join(MARKET, 'plugins/orchestra/hooks/codex/orchestra/roles/folder');

  assert.deepEqual(readdirSync(folder).sort(), ['builder.md', 'finisher.md', 'runner.md']);
});

test('blocks guard failures on both events and leaves Stop without onFailure', () => {
  const command = 'node "${PLUGIN_ROOT}/hooks/codex/autonomia/main.ts"';
  const guard = {
    type: 'command', timeout: 60, onFailure: 'block',
    command: `${ command } || { m="$(git rev-parse --git-common-dir 2>/dev/null)/yapus-codex-afk" `
      + '&& [ -e "$m" ] && exit 2; exit 0; }',
  };
  const handler = { type: 'command', command };
  const context = { ...handler, additionalContextLimit: 6000 };

  assert.deepEqual(readRecord(join(MARKET, 'plugins/autonomia/hooks.json')).hooks, {
    PreToolUse: [{ hooks: [{ ...guard, additionalContextLimit: 6000 }] }],
    PermissionRequest: [{ hooks: [guard] }],
    Stop: [{ hooks: [{ ...handler, command: `${ command } || exit 0`, timeout: 3600 }] }],
    UserPromptSubmit: [{ hooks: [{ ...context, timeout: 600 }] }],
    SessionStart: [{ hooks: [{ ...context, timeout: 30 }] }],
    SessionEnd: [{ hooks: [{ ...handler, timeout: 3 }] }],
  });
});

test('ships the discussion skill with the reader first and its wait', () => {
  const skill = readFileSync(join(MARKET, 'plugins/contextus/skills/discussion/SKILL.md'), 'utf8');

  assert.ok(skill.includes('With hybrid on start Claude (use discussion-reader) first, with the '
    + 'person’s words as typed and nothing of yours. Write your own points before you poll its '
    + 'answer. Before your first question, or the ok when none comes first, wait for that answer '
    + 'at most 60 seconds once your points are ready.'));
});

test('ships the afk skill with the hook and status guidance', () => {
  const skill = readFileSync(join(MARKET, 'plugins/autonomia/skills/afk/SKILL.md'), 'utf8');

  assert.ok(skill.includes('description: "Start, check, end or undo an Autonomia run in this '
    + 'Codex session."'));
  assert.ok(skill.includes('The autonomia hook has already acted on this request. After a start, '
    + 'read the whole run text at the path in your context before anything else and follow it; '
    + 'a refused start is no run. Off and undo were done by the hook: report its message. '
    + 'For status, append status and show the output. Never start, end or undo a run yourself.'));
});
