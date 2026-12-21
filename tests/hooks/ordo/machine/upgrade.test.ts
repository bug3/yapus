import assert from 'node:assert/strict';
import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import {
  existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { readPluginVersion } from '../../../../hooks/shared/read-plugin-version.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { getPluginCopy } from '../../../helpers/plugin/copy-plugin.ts';
import { makeEnv, makePluginCopy, runInstall } from './run-install.ts';

const UPGRADE_TIMEOUT_MS = 20000;
const PLUGIN = join(import.meta.dirname, '..', '..', '..', '..', 'plugins', 'ordo');
const PLUGIN_VERSION = readPluginVersion(PLUGIN);
const NEXT_VERSION = '99.0.0';
const ADDED_LINE = 'Added line.';
const LINK_REFUSAL = 'is a link; ordo writes its standards only into a folder of its own, '
  + 'nothing written';

interface Upgraded {
  readonly root: string;
  readonly home: string;
  readonly before: string;
  readonly upgradeRun: SpawnSyncReturns<string>;
}

// Installs, then upgrades from the same plugin copy; change may edit the copy
// first, and a case that gives it installs from a copy of its own.
function installThenUpgrade(
  t: TestContext,
  change?: (root: string) => void,
  extraEnv: NodeJS.ProcessEnv = {},
): Upgraded {
  const plugin = change === undefined ? getPluginCopy() : makePluginCopy(t);
  const { root, home } = runInstall(t, 'machine', { plugin });
  const before = snapshot(home);

  change?.(root);

  return { root, home, before, upgradeRun: runUpgrade(root, home, extraEnv) };
}

function runUpgrade(
  root: string,
  home: string,
  extraEnv: NodeJS.ProcessEnv = {},
): SpawnSyncReturns<string> {
  const entry = join(root, 'runtime', 'run.sh');

  return spawnSync('bash', [entry, 'ordo/machine', root, 'upgrade'], {
    encoding: 'utf8', env: makeEnv(home, extraEnv), timeout: UPGRADE_TIMEOUT_MS,
  });
}

// Installs, lets arrange change the rules directory, then upgrades from a
// plugin copy of its own whose git standard and one hook file each end in an
// added line, so a rule or a hook written shows; returns the home, ordo's
// folder under it before the upgrade, and the upgrade run.
function linkThenUpgrade(
  t: TestContext,
  arrange: (rulesDirectory: string) => void,
): Upgraded {
  const { root, home } = runInstall(t, 'machine', { plugin: makePluginCopy(t) });
  const ordo = join(home, '.yapus', 'ordo');
  const standard = join(root, 'standards', 'GIT.md');
  const hook = join(root, 'runtime', 'shared', 'read-catalog.ts');

  arrange(join(home, '.claude', 'rules', 'yapus', 'ordo'));
  writeFileSync(standard, `${ readFileSync(standard, 'utf8') }\n${ ADDED_LINE }\n`);
  writeFileSync(hook, `${ readFileSync(hook, 'utf8') }\n// ${ ADDED_LINE }\n`);
  bumpVersion(root);

  const before = snapshot(ordo);

  return { root, home, before, upgradeRun: runUpgrade(root, home) };
}

function bumpVersion(root: string): void {
  const manifest = join(root, '.claude-plugin', 'plugin.json');

  writeFileSync(
    manifest,
    readFileSync(manifest, 'utf8').replace(`"${ PLUGIN_VERSION }"`, `"${ NEXT_VERSION }"`),
  );
}

function gitConfig(home: string, args: string[]): string {
  return spawnSync('git', ['config', '--global', ...args], {
    encoding: 'utf8', env: makeEnv(home),
  }).stdout.trim();
}

// Every file under dir with its content, as one string.
function snapshot(dir: string): string {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
    .map((path) => `${ path }\n${ readFileSync(path, 'utf8') }`)
    .join('\n--\n');
}

test('upgrade on an unchanged plugin leaves every installed file byte-identical', (t) => {
  const { home, before, upgradeRun } = installThenUpgrade(t);

  assert.equal(upgradeRun.status, 0, upgradeRun.stderr);
  assert.match(upgradeRun.stdout, /yapus ordo upgrade: wrote/);
  assert.equal(snapshot(home), before);
});

test('upgrade after a plugin change rewrites the rule file and the stamp', (t) => {
  const { home, before, upgradeRun } = installThenUpgrade(t, (root) => {
    const standard = join(root, 'standards', 'GIT.md');

    writeFileSync(standard, `${ readFileSync(standard, 'utf8') }\nAdded line.\n`);
    bumpVersion(root);
  });
  const rule = readFileSync(
    join(home, '.claude', 'rules', 'yapus', 'ordo', 'git.md'),
    'utf8',
  );

  assert.equal(upgradeRun.status, 0, upgradeRun.stderr);
  assert.equal(
    readFileSync(join(home, '.yapus', 'ordo', 'version'), 'utf8'),
    NEXT_VERSION,
  );
  assert.match(rule, /Added line\./);
  assert.notEqual(snapshot(home), before);
});

test('upgrade removes a stale rule file and keeps the current ones', (t) => {
  const { root, home } = runInstall(t, 'machine');
  const rulesDirectory = join(home, '.claude', 'rules', 'yapus', 'ordo');

  writeFileSync(join(rulesDirectory, 'dropped.md'), 'stale');

  const upgradeRun = runUpgrade(root, home);

  assert.equal(upgradeRun.status, 0, upgradeRun.stderr);
  assert.equal(existsSync(join(rulesDirectory, 'dropped.md')), false);
  assert.equal(readdirSync(rulesDirectory).length, 17);
  assert.equal(existsSync(join(rulesDirectory, 'git.md')), true);
});

test('upgrade keeps a file of the rules directory that is not markdown', (t) => {
  const { root, home } = runInstall(t, 'machine');
  const rulesDirectory = join(home, '.claude', 'rules', 'yapus', 'ordo');

  writeFileSync(join(rulesDirectory, 'notes.txt'), 'mine');
  writeFileSync(join(rulesDirectory, 'dropped.md'), 'stale');

  const upgradeRun = runUpgrade(root, home);

  assert.equal(upgradeRun.status, 0, upgradeRun.stderr);
  assert.equal(readFileSync(join(rulesDirectory, 'notes.txt'), 'utf8'), 'mine');
  assert.equal(existsSync(join(rulesDirectory, 'dropped.md')), false);
});

test('upgrade keeps a directory named like a rule file and still succeeds', (t) => {
  const { root, home } = runInstall(t, 'machine');
  const folder = join(home, '.claude', 'rules', 'yapus', 'ordo', 'x.md');

  mkdirSync(folder);
  writeFileSync(join(folder, 'inner'), 'mine');

  const upgradeRun = runUpgrade(root, home);

  assert.equal(upgradeRun.status, 0, upgradeRun.stderr);
  assert.equal(readFileSync(join(folder, 'inner'), 'utf8'), 'mine');
});

test('upgrade after a change to a hook file rewrites that installed hook file', (t) => {
  const hook = join('shared', 'read-catalog.ts');
  const { home, upgradeRun } = installThenUpgrade(t, (root) => {
    const source = join(root, 'runtime', hook);

    writeFileSync(source, `${ readFileSync(source, 'utf8') }\n// Changed.\n`);
  });

  assert.equal(upgradeRun.status, 0, upgradeRun.stderr);
  assert.match(
    readFileSync(join(home, '.yapus', 'ordo', 'hooks', hook), 'utf8'),
    /\/\/ Changed\.\n$/,
  );
});

test('upgrade removes the hooks.new and hooks.old a killed run left', (t) => {
  const { root, home } = runInstall(t, 'machine');
  const ordo = join(home, '.yapus', 'ordo');
  const leftovers = [join(ordo, 'hooks.new'), join(ordo, 'hooks.old')];

  leftovers.forEach((leftover) => {
    mkdirSync(leftover);
    writeFileSync(join(leftover, 'stale'), 'x');
  });

  const upgradeRun = runUpgrade(root, home);

  assert.equal(upgradeRun.status, 0, upgradeRun.stderr);
  assert.deepEqual(leftovers.map((leftover) => existsSync(leftover)), [false, false]);
});

test('upgrade that fails in the hooks copy keeps the old hooks and the old stamp', (t) => {
  const { root, home, before, upgradeRun } = installThenUpgrade(t, (pluginRoot) => {
    bumpVersion(pluginRoot);
    rmSync(join(pluginRoot, 'runtime', 'shared', 'read-catalog.ts'));
  });
  const checkRun = spawnSync(
    'bash',
    [join(root, 'runtime', 'run.sh'), 'claude/ordo/check', root],
    { encoding: 'utf8', env: makeEnv(home), timeout: UPGRADE_TIMEOUT_MS },
  );

  assert.equal(upgradeRun.status, 2);
  assert.match(upgradeRun.stderr, /crashed/);
  assert.equal(snapshot(home), before);
  assert.equal(
    readFileSync(join(home, '.yapus', 'ordo', 'version'), 'utf8'),
    PLUGIN_VERSION,
  );
  assert.match(checkRun.stdout, /run \/ordo:upgrade/);
});

test('upgrade without a stamp is refused and writes nothing', (t) => {
  const { root, home } = runInstall(t, 'machine');

  rmSync(join(home, '.yapus', 'ordo', 'version'));
  rmSync(join(home, '.claude', 'rules', 'yapus', 'ordo', 'git.md'));

  const upgradeRun = runUpgrade(root, home);

  assert.equal(upgradeRun.status, 2);
  assert.match(upgradeRun.stderr, /is absent; the person can run \/ordo:machine or ask for it/);
  assert.equal(existsSync(join(home, '.claude', 'rules', 'yapus', 'ordo', 'git.md')), false);
  assert.equal(existsSync(join(home, '.yapus', 'ordo', 'version')), false);
});

test('upgrade sets the global hooks path when it is unset', (t) => {
  const { root, home } = runInstall(t, 'machine');

  gitConfig(home, ['--unset', 'core.hooksPath']);

  const upgradeRun = runUpgrade(root, home);

  assert.equal(upgradeRun.status, 0, upgradeRun.stderr);
  assert.equal(
    gitConfig(home, ['--get', 'core.hooksPath']),
    join(home, '.yapus', 'ordo', 'hooks', 'git'),
  );
});

test('upgrade refuses a foreign global hooks path and writes nothing', (t) => {
  const { root, home } = runInstall(t, 'machine');

  gitConfig(home, ['core.hooksPath', '/elsewhere']);
  rmSync(join(home, '.claude', 'rules', 'yapus', 'ordo', 'git.md'));

  const upgradeRun = runUpgrade(root, home);

  assert.equal(upgradeRun.status, 2);
  assert.match(upgradeRun.stderr, /\/elsewhere/);
  assert.equal(existsSync(join(home, '.claude', 'rules', 'yapus', 'ordo', 'git.md')), false);
});

test('upgrade refuses a hooks path injected through the environment', (t) => {
  const { root, home } = runInstall(t, 'machine');

  rmSync(join(home, '.claude', 'rules', 'yapus', 'ordo', 'git.md'));

  const upgradeRun = runUpgrade(root, home, {
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: '/old',
  });

  assert.equal(upgradeRun.status, 2);
  assert.match(upgradeRun.stderr, /retire it first/);
  assert.equal(existsSync(join(home, '.claude', 'rules', 'yapus', 'ordo', 'git.md')), false);
});

test('upgrade with the stamp writes the standards into CLAUDE_CONFIG_DIR', (t) => {
  const config = makeTempDir(t);
  const { home, upgradeRun } = installThenUpgrade(t, undefined, {
    CLAUDE_CONFIG_DIR: config,
  });

  assert.equal(upgradeRun.status, 0, upgradeRun.stderr);
  assert.equal(readdirSync(join(config, 'rules', 'yapus', 'ordo')).length, 17);
  assert.equal(readdirSync(join(home, '.claude', 'rules', 'yapus', 'ordo')).length, 17);
});

test('upgrade refuses a rules directory that is a link before any hook', (t) => {
  const elsewhere = join(makeTempDir(t), 'standards');
  const { home, before, upgradeRun } = linkThenUpgrade(t, (rulesDirectory) => {
    renameSync(rulesDirectory, elsewhere);
    symlinkSync(elsewhere, rulesDirectory);
  });
  const rules = join(home, '.claude', 'rules', 'yapus', 'ordo');

  assert.equal(upgradeRun.status, 2);
  assert.equal(upgradeRun.stderr, `yapus ordo upgrade: ${ rules } ${ LINK_REFUSAL }\n`);
  assert.equal(snapshot(join(home, '.yapus', 'ordo')), before);
  assert.equal(readdirSync(elsewhere).length, 17);
  assert.doesNotMatch(readFileSync(join(elsewhere, 'git.md'), 'utf8'), /Added line\./);
});

// Each folder above ordo's own that may be a link: its name, its distance
// above the rules directory and the path below it.
const LINKED_PARENTS = [
  { parent: 'rules/yapus', levels: 1, below: ['ordo'] },
  { parent: 'rules', levels: 2, below: ['yapus', 'ordo'] },
] as const;

for (const { parent, levels, below } of LINKED_PARENTS) {
  test(`upgrade writes the standards through a linked ${ parent } above ordo's folder`, (t) => {
    const elsewhere = join(makeTempDir(t), 'linked');
    const { home, upgradeRun } = linkThenUpgrade(t, (rulesDirectory) => {
      const folder = levels === 1 ? dirname(rulesDirectory) : dirname(dirname(rulesDirectory));

      renameSync(folder, elsewhere);
      symlinkSync(elsewhere, folder);
    });

    assert.equal(upgradeRun.status, 0, upgradeRun.stderr);
    assert.match(readFileSync(join(elsewhere, ...below, 'git.md'), 'utf8'), /Added line\./);
    assert.equal(
      readFileSync(join(home, '.yapus', 'ordo', 'version'), 'utf8'),
      NEXT_VERSION,
    );
  });
}

test('upgrade refuses a standard that is a link before any hook', (t) => {
  const outside = join(makeTempDir(t), 'git.md');
  const { home, before, upgradeRun } = linkThenUpgrade(t, (rulesDirectory) => {
    writeFileSync(outside, 'mine');
    rmSync(join(rulesDirectory, 'git.md'));
    symlinkSync(outside, join(rulesDirectory, 'git.md'));
  });
  const standard = join(home, '.claude', 'rules', 'yapus', 'ordo', 'git.md');

  assert.equal(upgradeRun.status, 2);
  assert.equal(upgradeRun.stderr, `yapus ordo upgrade: ${ standard } ${ LINK_REFUSAL }\n`);
  assert.equal(snapshot(join(home, '.yapus', 'ordo')), before);
  assert.equal(readFileSync(outside, 'utf8'), 'mine');
});

test('upgrade refuses a standard with another hard link before any hook', (t) => {
  const outside = join(makeTempDir(t), 'git.md');
  const { home, before, upgradeRun } = linkThenUpgrade(t, (rulesDirectory) => {
    writeFileSync(outside, 'mine');
    rmSync(join(rulesDirectory, 'git.md'));
    linkSync(outside, join(rulesDirectory, 'git.md'));
  });
  const standard = join(home, '.claude', 'rules', 'yapus', 'ordo', 'git.md');

  assert.equal(upgradeRun.status, 2);
  assert.equal(upgradeRun.stderr, `yapus ordo upgrade: ${ standard } ${ LINK_REFUSAL }\n`);
  assert.equal(snapshot(join(home, '.yapus', 'ordo')), before);
  assert.equal(readFileSync(outside, 'utf8'), 'mine');
});
