import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { manageNativeAgents } from '../../../hooks/codex/package/agents/native-agent.ts';
import {
  buildCurrent, buildMarket, currentMarket,
} from '../../../hooks/codex/package/build-market.ts';
import { getDigest } from '../../../hooks/codex/package/get-digest.ts';
import { managePlugins } from '../../../hooks/codex/package/manage-plugins.ts';
import { plugin, SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { FLAG } from '../../../hooks/codex/package/store-roots.ts';
import { readDecisionRows } from '../../../hooks/shared/decisions/read-decision-rows.ts';
import { LIMIT } from '../../../hooks/shared/settings/read-limit.ts';
import { getSettingPath } from '../../../hooks/shared/settings/resolve-setting.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { type Lab, live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import {
  codexKeys,
  codexStateRoot,
  decisionsDirectory,
  runtimeRoot,
} from '../../../hooks/shared/store/layout/machine-store.ts';

const MAIN = join(import.meta.dirname, '../../../hooks/codex/package/main.ts');

// An installed command of a plugin, as the model calls it through its shell.
function action(lab: Lab, name: string, args: string) {
  const base = join(lab.codex, 'plugins/cache/yapus', name, plugin(name).version);
  const command = join(base, 'hooks/codex', name, 'commands/main.ts');

  return { name: 'exec_command', args: { cmd: `node "${ command }" ${ args }` } };
}

// Installs yapus with the store roots granted on the flag.
function grantStore(lab: Lab): string {
  const directory = join(lab.root, 'local market');

  buildCurrent(directory);
  managePlugins(lab, { action: 'install', name: 'yapus', directory, writableRoots: true });

  return directory;
}

function exits(replies: string): string[] {
  return Array.from(replies.matchAll(/Process exited with code (\d+)/g), (match) => match[1] ?? '');
}

test('checks the plugin listing without probing the CLI version', (t) => {
  const { cwd, env } = makeLab(t);
  const cli = join(cwd, 'codex');

  writeFileSync(cli, [
    '#!/bin/sh', '[ "$1 $2 $3" = "plugin marketplace list" ] || exit 1',
    'echo \'{"marketplaces":{}}\'',
  ].join('\n'), { mode: 0o700 });
  mkdirSync(currentMarket(cwd));

  assert.throws(() => managePlugins({ cli, env }, {
    action: 'doctor', directory: cwd, name: 'orchestra',
  }), /Unexpected Codex plugin listing/);
});

// A Codex that lists ordo, installed and enabled from the market it names, for
// the two listings doctor reads.
function listOrdo(lab: Lab): { readonly cli: string; readonly directory: string } {
  const directory = join(lab.root, 'market');
  const cli = join(lab.root, 'listing-codex');
  const { version } = plugin('ordo');

  buildCurrent(directory);
  cpSync(join(currentMarket(directory), 'plugins/ordo'),
    join(lab.codex, 'plugins/cache/yapus/ordo', version), { recursive: true });

  const marketplaces = [{ name: 'yapus', root: realpathSync(currentMarket(directory)) }];
  const installed = [{ name: 'ordo', version, enabled: true }];

  writeFileSync(cli, [
    '#!/bin/sh', 'case "$2" in',
    `marketplace) echo '${ JSON.stringify({ marketplaces }) }' ;;`,
    `*) echo '${ JSON.stringify({ installed }) }' ;;`, 'esac',
  ].join('\n'), { mode: 0o700 });

  return { cli, directory };
}

test('doctor outside a session points to a session for the check of the hooks', (t) => {
  const lab = makeLab(t);
  const { cli, directory } = listOrdo(lab);
  const [report] = managePlugins({ ...lab, cli }, { action: 'doctor', directory, name: 'ordo' });

  assert.match(report ?? '',
    /^ordo [\d.]+ installed\. Run doctor from a Codex session to check that its hooks run\.$/);
});

test('doctor in a session no hook left its mark in calls the hook unverified', (t) => {
  const lab = makeLab(t);
  const { cli, directory } = listOrdo(lab);
  const env = { ...lab.env, CODEX_THREAD_ID: 'unmarked' };
  const [report] = managePlugins({ cli, env }, { action: 'doctor', directory, name: 'ordo' });

  assert.match(report ?? '', /^ordo [\d.]+ installed\. Hook unverified\. Review \/hooks/);
});

test('installs dependencies once without claiming trust and retains history on removal',
  live, (t) => {
    const lab = makeLab(t);
    const directory = installYapus(lab, 'autonomia');
    const name = 'autonomia';
    const again = managePlugins(lab, { action: 'install', directory, name });
    const report = managePlugins(lab, { action: 'doctor', directory, name });

    assert.equal(again.filter((line) => line.includes('already installed')).length, 4);
    assert.equal(report.filter((line) => line.includes('Run doctor from')).length, 4);
    assert.equal(existsSync(join(lab.root, 'claude')), false);
    assert.equal(existsSync(join(lab.root, 'home/.claude')), false);
    const limit = getSettingPath(codexStateRoot(lab.env), LIMIT);

    mkdirSync(dirname(limit), { recursive: true });
    writeFileSync(limit, '1');
    assert.deepEqual(managePlugins(lab, { action: 'remove', directory, name }),
      ['autonomia removed. Yapus history retained.']);
    assert.equal(readFileSync(limit, 'utf8'), '1');
    assert.equal(managePlugins(lab, { action: 'doctor', directory, name })
      .filter((line) => line.includes('missing')).length, 1);
  });

test('restarts with only installed copies after the market goes away', live, async (t) => {
  const lab = makeLab(t);
  const probe = await runScenario(lab, ['finish'], { install() {
    const directory = installYapus(lab);

    renameSync(directory, join(lab.root, 'offline'));
  } });

  assert.doesNotMatch(probe.log, /MODULE_NOT_FOUND|hook failed/i);
  assert.ok(existsSync(runtimeRoot(lab.env.HOME ?? '', codexKeys(lab.env))), probe.log);
});

test('remove and doctor name a missing marketplace and its rebuild', live, (t) => {
  const lab = makeLab(t);
  const directory = installYapus(lab, 'ordo');
  const place = /^Error: Local yapus marketplace missing at [^\n]*\/local market\. /;
  const step = /Run build at that path to bring back remove and doctor$/;
  const missing = new RegExp(`${ place.source }${ step.source }`);

  renameSync(directory, join(lab.root, 'offline'));
  assert.throws(() => managePlugins(lab, { action: 'remove', directory, name: 'ordo' }), missing);
  assert.throws(() => managePlugins(lab, { action: 'doctor', directory, name: 'ordo' }), missing);
});

test('doctor and remove work again after a build at the missing marketplace path', live, (t) => {
  const lab = makeLab(t);
  const directory = installYapus(lab, 'ordo');

  renameSync(directory, join(lab.root, 'offline'));
  buildCurrent(directory);
  assert.match(managePlugins(lab, { action: 'doctor', directory, name: 'ordo' }).join('\n'),
    /^ordo [\d.]+ installed\. Run doctor from a Codex session/);
  assert.deepEqual(managePlugins(lab, { action: 'remove', directory, name: 'ordo' }),
    ['ordo removed. Yapus history retained.']);
});

test('a direct Contextus install reports missing components on the first prompt',
  live, async (t) => {
    const lab = makeLab(t);
    const probe = await runScenario(lab, ['finish'], { install() {
      const directory = join(lab.root, 'market');
      const invoke = (args: readonly string[]) => execFileSync(lab.cli, args, {
        env: lab.env, cwd: lab.cwd, timeout: 10000,
      });

      buildMarket(directory);
      invoke(['plugin', 'marketplace', 'add', directory]);
      invoke(['plugin', 'add', 'contextus@yapus']);
    } });

    assert.match(probe.messages[0] ?? '', /contextus needs orchestra, memento/, probe.log);
  });

test('a Contextus install with its dependencies reports no missing component', live, async (t) => {
  const lab = makeLab(t);
  const probe = await runScenario(lab, ['finish'], {
    install: () => installYapus(lab, 'contextus'),
  });
  const first = probe.messages[0] ?? '';

  assert.match(first, /fixture-task/, probe.log);
  assert.doesNotMatch(first, /needs/, probe.log);
});

test('refuses a modified marketplace before registration', live, (t) => {
  const lab = makeLab(t);
  const directory = join(lab.root, 'market');

  buildCurrent(directory);
  writeFileSync(join(currentMarket(directory), 'plugins/memento/hooks.json'), '{}');

  assert.throws(() => managePlugins(lab, { action: 'install', name: 'memento', directory }),
    /differs/);
  const listing = execFileSync(lab.cli, ['plugin', 'marketplace', 'list', '--json'], {
    env: lab.env, cwd: lab.cwd, encoding: 'utf8', timeout: 10000,
  });

  assert.match(listing, /"marketplaces"/);
  assert.doesNotMatch(listing, /"name"\s*:\s*"yapus"/);
});

test('lists what an upgrade installs before it changes anything', live, (t) => {
  const lab = makeLab(t);
  const directory = installYapus(lab, 'ordo');

  writeFileSync(join(currentMarket(directory), 'notes.md'), 'local');
  const upgrade = spawnSync(process.execPath, [MAIN, 'upgrade', directory], {
    env: lab.env, encoding: 'utf8', timeout: 30000,
  });

  assert.equal(upgrade.stderr, 'Yapus packages. Upgrade selects ordo, memento, orchestra, '
    + 'contextus, autonomia. Not installed, added with their hooks: memento, orchestra, '
    + 'contextus, autonomia.\nYapus packages. The marketplace was modified. Keep local changes '
    + 'and use a fresh build\n');
});

test('names the previous marketplace when an upgrade fails after the swap', live, (t) => {
  const lab = makeLab(t);
  const directory = join(lab.root, 'market');
  const market = currentMarket(directory);
  const manifest = join(market, 'plugins/ordo/plugin.json');
  const cli = join(lab.root, 'codex-without-add');
  const invoke = (args: readonly string[]) => execFileSync(lab.cli, args, {
    env: lab.env, cwd: lab.cwd, timeout: 15000,
  });

  buildCurrent(directory);
  writeFileSync(manifest, readFileSync(manifest, 'utf8').replace(plugin('ordo').version, '0.1.0'));
  writeFileSync(join(market, 'yapus-build.json'),
    JSON.stringify({ format: 1, digest: getDigest(market, 'yapus-build.json') }));
  invoke(['plugin', 'marketplace', 'add', market]);
  invoke(['plugin', 'add', 'ordo@yapus']);
  writeFileSync(cli, '#!/bin/sh\ncase "$1 $2" in "plugin add") echo refused >&2; exit 3;; esac\n'
    + `exec '${ lab.cli }' "$@"\n`);
  chmodSync(cli, 0o755);

  assert.throws(() => managePlugins({ cli, env: lab.env }, {
    action: 'upgrade', directory, name: 'ordo',
  }), /^Error: [^\n]*Previous marketplace kept at \S*\/market\/previous\/[0-9a-f-]+$/);
});

test('names the previous marketplace when the cache check throws after the swap', live, (t) => {
  const lab = makeLab(t);
  const directory = join(lab.root, 'market');
  const market = currentMarket(directory);
  const manifest = join(market, 'plugins/ordo/plugin.json');
  const cache = join(lab.env.CODEX_HOME ?? '', 'plugins/cache/yapus/ordo', plugin('ordo').version);
  const cli = join(lab.root, 'codex-with-link');
  const failure = /^Error: Non-file in package at link\. Previous marketplace kept at \S*\/market\//;
  const invoke = (args: readonly string[]) => execFileSync(lab.cli, args, {
    env: lab.env, cwd: lab.cwd, timeout: 15000,
  });

  buildCurrent(directory);
  writeFileSync(manifest, readFileSync(manifest, 'utf8').replace(plugin('ordo').version, '0.1.0'));
  writeFileSync(join(market, 'yapus-build.json'),
    JSON.stringify({ format: 1, digest: getDigest(market, 'yapus-build.json') }));
  invoke(['plugin', 'marketplace', 'add', market]);
  invoke(['plugin', 'add', 'ordo@yapus']);
  writeFileSync(cli, `#!/bin/sh\ncase "$1 $2" in "plugin add") '${ lab.cli }' "$@" || exit $?; `
    + `ln -s missing '${ cache }/link'; exit 0;; esac\nexec '${ lab.cli }' "$@"\n`);
  chmodSync(cli, 0o755);

  assert.throws(() => managePlugins({ cli, env: lab.env }, {
    action: 'upgrade', directory, name: 'ordo',
  }), new RegExp(`${ failure.source }previous\\/[0-9a-f-]+$`));
});

test('the store roots flag writes the Codex config once and only when given', live, (t) => {
  const lab = makeLab(t);
  const config = join(lab.codex, 'config.toml');
  const directory = installYapus(lab);
  const before = readFileSync(config, 'utf8');
  const report = managePlugins(lab, { action: 'doctor', directory, name: 'yapus' });

  assert.match(report.at(-1) ?? '',
    new RegExp(`^Decision record not granted to the sandbox in .* ${ FLAG } `));
  assert.equal(readFileSync(config, 'utf8'), before);

  const granted = managePlugins(lab, {
    action: 'install', directory, name: 'yapus', writableRoots: true,
  });
  const after = readFileSync(config, 'utf8');
  const again = spawnSync(process.execPath, [MAIN, 'doctor', directory, 'yapus', FLAG], {
    env: lab.env, encoding: 'utf8', timeout: 30000,
  });

  assert.match(granted.at(-1) ?? '', /^Decision record granted to the sandbox in /);
  assert.ok(after.startsWith(before), after);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Decision record already granted to the sandbox in /);
  assert.equal(readFileSync(config, 'utf8'), after);
});

test('the store roots flag refuses a sandbox table of the person before any change', live, (t) => {
  const lab = makeLab(t);
  const config = join(lab.codex, 'config.toml');
  const directory = join(lab.root, 'local market');
  const own = '[sandbox_workspace_write]\nnetwork_access = false\n';

  buildCurrent(directory);
  writeFileSync(config, own);
  assert.throws(() => managePlugins(lab, {
    action: 'install', directory, name: 'ordo', writableRoots: true,
  }), /outside the yapus store roots lines, so nothing was written/);
  assert.equal(readFileSync(config, 'utf8'), own);
  assert.equal(existsSync(join(lab.codex, 'plugins/cache/yapus/ordo')), false);
});

// Codex's macOS sandbox names its refusal (write-refusal.ts); no other sandbox was measured.
const SEATBELT = {
  ...live,
  skip: process.platform === 'darwin' ? live.skip : 'the sandbox answer is measured on macOS',
};

test('with the decision record granted a record writes and a check and a checkpoint ask',
  SEATBELT,
  async (t) => {
    const lab = makeLab(t);
    const probe = await runScenario(lab, [
      action(lab, 'memento', 'record decide --question TTL --choice 10 --quote "ten minutes"'),
      action(lab, 'orchestra', 'status run -- node --version'),
      action(lab, 'memento', 'handoff checkpoint cache 1 checked cleanup'),
      'finish',
    ], { install: grantStore, prompt: 'Use ten minutes' });
    const replies = probe.messages.at(-1) ?? '';
    const home = lab.env.HOME ?? '';
    const [decision] = readDecisionRows(decisionsDirectory(home)).rows;
    const refused = (path: string) => `does not let the command write ${ path }`;

    assert.deepEqual(exits(replies), ['0', '2', '2'], replies.slice(-1400));
    assert.equal(decision?.kind, 'typed');
    // The check writes its evidence and the checkpoint takes the ledger lock, both under
    // the runtime, before the checkpoint reaches the work record.
    assert.equal(replies.split(refused(runtimeRoot(home, codexKeys(lab.env)))).length - 1, 2,
      replies.slice(-1400));
    assert.equal(replies.match(/Approve this one command to run outside the sandbox/g)?.length,
      2);
  });

// The runtime stays out of the grant, so a refused setting keeps the typed
// request and the approved rerun still finds it.
test('with the decision record granted a refused setting keeps its request for a rerun',
  SEATBELT,
  async (t) => {
    const lab = makeLab(t);
    const probe = await runScenario(lab, [
      action(lab, 'orchestra', 'agent-limit 1'),
      action(lab, 'orchestra', 'agent-limit 1'),
      'finish',
    ], { install: grantStore, prompt: '$orchestra:agent-limit 1' });
    const replies = probe.messages.at(-1) ?? '';
    const runtime = runtimeRoot(lab.env.HOME ?? '', codexKeys(lab.env));

    assert.deepEqual(exits(replies), ['2', '2'], replies.slice(-1400));
    assert.doesNotMatch(replies, /Expected an explicit user request/);
    assert.equal(replies.split(`does not let the command write ${ runtime }`).length, 3,
      replies.slice(-1400));
    assert.equal(existsSync(getSettingPath(codexStateRoot(lab.env), LIMIT)), false);
  });

function nativeAgentFixture(lab: Lab, filename: string) {
  const directory = join(lab.root, 'market');
  const cli = join(lab.root, 'fixture-cli');
  const name = 'orchestra';
  const { version } = plugin(name);
  const root = currentMarket(directory);
  const cache = join(lab.codex, 'plugins/cache/yapus/orchestra', version);
  const agent = join(lab.codex, 'agents', filename);

  buildCurrent(directory);
  writeFileSync(cli, `#!${ process.execPath }
const fs = require('node:fs');
const cache = ${ JSON.stringify(cache) };
const pkg = ${ JSON.stringify({ name, version, enabled: true }) };
switch (process.argv.slice(2, 4).join(' ')) {
  case 'plugin marketplace':
    console.log(JSON.stringify({
      marketplaces: [{ name: 'yapus', root: ${ JSON.stringify(root) } }],
    }));
    break;
  case 'plugin list':
    console.log(JSON.stringify({ installed: fs.existsSync(cache) ? [pkg] : [] }));
    break;
  case 'plugin add':
    fs.cpSync(${ JSON.stringify(join(root, 'plugins/orchestra')) }, cache, { recursive: true });
    break;
  case 'plugin remove':
    fs.rmSync(cache, { recursive: true });
    break;
  default:
    process.exitCode = 2;
}
`, { mode: 0o700 });

  return { agent, cache, run: (operation: string) =>
    managePlugins({ ...lab, cli }, { action: operation, name, directory }) };
}

test('restores the Codex agent on reinstall and removes the generated definition', (t) => {
  const { run, agent, cache } = nativeAgentFixture(makeLab(t), 'orchestra_mcp-operator.toml');

  assert.match(run('install').join('\n'), /installed. Review/);
  const content = readFileSync(agent, 'utf8');

  assert.match(content, /name = "orchestra:mcp-operator"/);
  assert.match(content, /description = "Operates/);
  assert.match(content, /developer_instructions = .*return BLOCKED/);
  assert.doesNotMatch(content, /sonnet|disallowedTools|effort|maxTurns|omitClaudeMd/);
  assert.match(readFileSync(join(cache, 'hooks.json'), 'utf8'), /SubagentStart.*SubagentStop/s);
  unlinkSync(agent);
  assert.match(run('install').join('\n'), /already installed/);
  assert.equal(readFileSync(agent, 'utf8'), content);
  run('remove');
  assert.equal(existsSync(agent), false);
});

test('reports and preserves a foreign or edited agent on install and removal', (t) => {
  const { run, agent } = nativeAgentFixture(makeLab(t), 'orchestra_mcp-operator.toml');
  const own = 'name = "mine"\n';

  mkdirSync(dirname(agent));
  writeFileSync(agent, own);
  assert.match(run('install').join('\n'), /Kept.*orchestra_mcp-operator/);
  assert.equal(readFileSync(agent, 'utf8'), own);
  assert.match(run('remove').join('\n'), /Kept.*orchestra_mcp-operator/);
  assert.equal(readFileSync(agent, 'utf8'), own);
});

test('install and removal retire the generated legacy operator', (t) => {
  const { codex } = makeLab(t);
  const agent = join(codex, 'agents/orchestra_mcp-operator.toml');
  const legacy = join(dirname(agent), 'yapus-mcp-operator.toml');

  manageNativeAgents(codex, SOURCE, 'install');
  const content = readFileSync(agent, 'utf8').replace('orchestra:mcp-operator',
    'yapus-mcp-operator');

  writeFileSync(legacy, content);
  manageNativeAgents(codex, SOURCE, 'install');
  assert.equal(existsSync(legacy), false);
  writeFileSync(legacy, content);
  manageNativeAgents(codex, SOURCE, 'remove');
  assert.equal(existsSync(legacy), false);
});

test('install and removal report and keep an edited legacy operator', (t) => {
  const { codex } = makeLab(t);
  const agent = join(codex, 'agents/yapus-mcp-operator.toml');

  mkdirSync(dirname(agent));
  writeFileSync(agent, 'local');
  assert.match(manageNativeAgents(codex, SOURCE, 'install').join('\n'),
    /Kept.*yapus-mcp-operator/);
  assert.match(manageNativeAgents(codex, SOURCE, 'remove').join('\n'),
    /Kept.*yapus-mcp-operator/);
  assert.equal(readFileSync(agent, 'utf8'), 'local');
});
