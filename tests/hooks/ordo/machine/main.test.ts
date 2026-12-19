import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readNameList } from '../../../../hooks/ordo/machine/read-name-list.ts';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import { readPluginVersion } from '../../../../hooks/shared/read-plugin-version.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { makeEnv, runInstall, spawnInstall } from './run-install.ts';

const PLUGIN = join(import.meta.dirname, '..', '..', '..', '..', 'plugins', 'ordo');
const RULES = join('rules', 'yapus', 'ordo');
const LINK_REFUSAL = 'is a link; ordo writes its standards only into a folder of its own, '
  + 'nothing written';

// The undo lines of an install whose hooks are its own.
function getUndo(home: string, rulesDirectory: string): string {
  const ordo = join(home, '.claude', 'yapus', 'ordo');
  const hooks = join(ordo, 'hooks');

  return [
    'To undo:',
    `  remove ${ rulesDirectory }/, ordo's own folder`,
    `  remove ${ join(ordo, 'version') }`,
    `  git config --global --unset core.hooksPath, while it is ${ join(hooks, 'git') }, `
    + `and remove ${ hooks }/, when Codex does not use these hooks; the exclusion list `
    + `${ join(ordo, 'excluded.json') } stays, so excluded projects stay excluded`,
    '',
  ].join('\n');
}

test('writes 17 rendered rule files and the version stamp', (t) => {
  const { home, installRun } = runInstall(t, 'machine');
  const rules = join(home, '.claude', 'rules', 'yapus', 'ordo');
  const manifest: unknown = JSON.parse(
    readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'),
  );

  assert.equal(installRun.status, 0, installRun.stderr);
  assert.equal(readdirSync(rules).length, 17);
  assert.ok(!readFileSync(join(rules, 'principles.md'), 'utf8').startsWith('---'));
  const gitRule = readFileSync(join(rules, 'git.md'), 'utf8');

  assert.ok(!gitRule.includes('hooks/shared/'));
  assert.ok(gitRule.includes('.claude/yapus/ordo/scopes.json'));
  assert.equal(
    readFileSync(join(home, '.claude', 'yapus', 'ordo', 'version'), 'utf8'),
    isRecord(manifest) ? manifest.version : undefined,
  );
  assert.ok(installRun.stdout.endsWith(getUndo(home, rules)));
});

test('writes the standards into CLAUDE_CONFIG_DIR and none under the home', (t) => {
  const config = makeTempDir(t);
  const { home, installRun } = runInstall(t, 'machine', {
    extraEnv: { CLAUDE_CONFIG_DIR: config },
  });
  const rules = join(config, RULES);

  assert.equal(installRun.status, 0, installRun.stderr);
  assert.equal(readdirSync(rules).length, 17);
  assert.equal(existsSync(join(home, '.claude', 'rules')), false);
  assert.equal(existsSync(join(home, '.claude', 'yapus', 'ordo', 'version')), true);
  assert.ok(installRun.stdout.endsWith(getUndo(home, rules)));
});

test('refuses a relative CLAUDE_CONFIG_DIR and writes nothing', (t) => {
  const { home, installRun } = runInstall(t, 'machine', {
    extraEnv: { CLAUDE_CONFIG_DIR: 'profile' },
  });

  assert.equal(installRun.status, 2);
  assert.equal(
    installRun.stderr,
    'yapus ordo machine: CLAUDE_CONFIG_DIR is profile, not an absolute path; '
    + 'set it to an absolute path, nothing written\n',
  );
  assert.equal(existsSync(join(home, '.claude')), false);
  assert.equal(existsSync(join(home, '.gitconfig')), false);
});

test('refuses the home\'s rules directory with CLAUDE_CONFIG_DIR set and writes nothing', (t) => {
  const config = makeTempDir(t);
  const { home, installRun } = runInstall(t, 'machine', {
    arrange: (homeDir) => {
      mkdirSync(join(homeDir, '.claude', RULES), { recursive: true });
    },
    extraEnv: { CLAUDE_CONFIG_DIR: config },
  });

  assert.equal(installRun.status, 2);
  assert.ok(
    installRun.stderr.includes(`\n${ join(home, '.claude', RULES) } exists; remove it first\n`),
  );
  assert.deepEqual(readdirSync(config), []);
  assert.equal(existsSync(join(home, '.claude', 'yapus')), false);
  assert.equal(existsSync(join(home, '.gitconfig')), false);
});

test('refuses the rules directory of CLAUDE_CONFIG_DIR and writes nothing', (t) => {
  const config = makeTempDir(t);

  mkdirSync(join(config, RULES), { recursive: true });

  const { home, installRun } = runInstall(t, 'machine', {
    extraEnv: { CLAUDE_CONFIG_DIR: config },
  });

  assert.equal(installRun.status, 2);
  assert.ok(installRun.stderr.includes(`\n${ join(config, RULES) } exists; remove it first\n`));
  assert.deepEqual(readdirSync(join(config, RULES)), []);
  assert.equal(existsSync(join(home, '.claude')), false);
  assert.equal(existsSync(join(home, '.gitconfig')), false);
});

// Each folder above ordo's own that may be a link, and the path below it.
const LINKED_PARENTS = [
  { parent: 'rules', below: join('yapus', 'ordo') },
  { parent: join('rules', 'yapus'), below: 'ordo' },
] as const;

for (const { parent, below } of LINKED_PARENTS) {
  test(`writes the standards through a linked ${ parent } above ordo's folder`, (t) => {
    const config = makeTempDir(t);
    const elsewhere = makeTempDir(t);
    const link = join(config, parent);

    mkdirSync(join(link, '..'), { recursive: true });
    symlinkSync(elsewhere, link);

    const { installRun } = runInstall(t, 'machine', { extraEnv: { CLAUDE_CONFIG_DIR: config } });

    assert.equal(installRun.status, 0, installRun.stderr);
    assert.equal(readdirSync(join(elsewhere, below)).length, 17);
  });
}

test('refuses a rules directory that is a link before any hook', (t) => {
  const config = makeTempDir(t);
  const rules = join(config, RULES);

  mkdirSync(join(config, 'rules', 'yapus'), { recursive: true });
  symlinkSync(join(makeTempDir(t), 'missing'), rules);

  const { home, installRun } = runInstall(t, 'machine', {
    extraEnv: { CLAUDE_CONFIG_DIR: config },
  });

  assert.equal(installRun.status, 2);
  assert.equal(installRun.stderr, `yapus ordo machine: ${ rules } ${ LINK_REFUSAL }\n`);
  assert.equal(existsSync(join(home, '.claude')), false);
  assert.equal(existsSync(join(home, '.gitconfig')), false);
});

test('refuses an existing stamp and writes nothing', (t) => {
  const { home, installRun } = runInstall(t, 'machine', { arrange: (homeDir) => {
    mkdirSync(join(homeDir, '.claude', 'yapus', 'ordo'), { recursive: true });
    writeFileSync(join(homeDir, '.claude', 'yapus', 'ordo', 'version'), '0.0.1');
  } });

  assert.equal(installRun.status, 2);
  assert.match(installRun.stderr, /exists; the person can run \/ordo:upgrade or ask for it/);
  assert.equal(existsSync(join(home, '.claude', 'rules')), false);
  assert.equal(existsSync(join(home, '.gitconfig')), false);
});

test('refuses an existing rules directory and writes nothing', (t) => {
  const { home, installRun } = runInstall(t, 'machine', { arrange: (homeDir) => {
    mkdirSync(join(homeDir, '.claude', 'rules', 'yapus', 'ordo'), { recursive: true });
  } });
  const rulesDirectory = join(home, '.claude', 'rules', 'yapus', 'ordo');

  assert.equal(installRun.status, 2);
  assert.ok(installRun.stderr.includes(`\n${ rulesDirectory } exists; remove it first\n`));
  assert.deepEqual(readdirSync(rulesDirectory), []);
  assert.equal(existsSync(join(home, '.claude', 'yapus', 'ordo')), false);
  assert.equal(existsSync(join(home, '.gitconfig')), false);
});

test('refuses an unknown mode and writes nothing', (t) => {
  const { home, installRun } = runInstall(t, 'repair');

  assert.equal(installRun.status, 2);
  assert.equal(existsSync(join(home, '.claude')), false);
});

test('sets the global hooks path to the installed directory and prints its undo', (t) => {
  const { home, installRun } = runInstall(t, 'machine');
  const hooksPath = spawnSync('git', ['config', '--global', '--get', 'core.hooksPath'], {
    encoding: 'utf8', env: makeEnv(home),
  });

  assert.equal(
    hooksPath.stdout.trim(),
    join(home, '.claude', 'yapus', 'ordo', 'hooks', 'git'),
  );
  assert.match(installRun.stdout, /git config --global --unset core\.hooksPath/);
});

test('refuses a foreign global hooks path and writes nothing', (t) => {
  const config = '[core]\n\thooksPath = /elsewhere\n';
  const { home, installRun } = runInstall(t, 'machine', { arrange: (homeDir) => {
    writeFileSync(join(homeDir, '.gitconfig'), config);
  } });

  assert.equal(installRun.status, 2);
  assert.match(installRun.stderr, /\/elsewhere/);
  assert.equal(existsSync(join(home, '.claude')), false);
  assert.equal(readFileSync(join(home, '.gitconfig'), 'utf8'), config);
});

test('refuses a hooks path injected through the environment and writes nothing', (t) => {
  const { home, installRun } = runInstall(t, 'machine', { extraEnv: {
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'user.name',
    GIT_CONFIG_VALUE_0: 'x',
    GIT_CONFIG_KEY_1: 'core.hooksPath',
    GIT_CONFIG_VALUE_1: '/old',
  } });

  assert.equal(installRun.status, 2);
  assert.match(installRun.stderr, /retire it first/);
  assert.equal(existsSync(join(home, '.claude')), false);
  assert.equal(existsSync(join(home, '.gitconfig')), false);
});

test('leaves no rule, stamp or git config when hooks fail, and a re-run installs', (t) => {
  const listed = readNameList(
    join(PLUGIN, 'runtime', 'ordo', 'machine', 'hook-files.json'),
  )[0] ?? '';
  const { root, home, installRun } = runInstall(t, 'machine', { arrangePlugin: (pluginRoot) => {
    rmSync(join(pluginRoot, 'runtime', listed));
  } });

  assert.equal(installRun.status, 2);
  assert.equal(existsSync(join(home, '.claude', 'rules')), false);
  assert.equal(existsSync(join(home, '.claude', 'yapus', 'ordo', 'version')), false);
  assert.equal(existsSync(join(home, '.gitconfig')), false);

  copyFileSync(join(PLUGIN, 'runtime', listed), join(root, 'runtime', listed));

  const rerun = spawnInstall({ root, home, mode: 'machine' });

  assert.equal(rerun.status, 0, rerun.stderr);
  assert.equal(readdirSync(join(home, '.claude', 'rules', 'yapus', 'ordo')).length, 17);
});

test('refuses a newer portable stamp and writes nothing', (t) => {
  const { home, installRun } = runInstall(t, 'machine', { arrange: (homeDir) => {
    mkdirSync(join(homeDir, '.yapus', 'ordo', 'hooks', 'git'), { recursive: true });
    writeFileSync(join(homeDir, '.yapus', 'ordo', 'hooks', 'git', 'newer'), 'x');
    writeFileSync(join(homeDir, '.yapus', 'ordo', 'version'), '99.0.0');
  } });
  const shared = join(home, '.yapus', 'ordo');

  assert.equal(installRun.status, 2);
  assert.match(installRun.stderr, /^yapus ordo machine: refused, nothing written\n/);
  assert.match(
    installRun.stderr,
    /version is at 99\.0\.0, newer than this plugin's \S+; update the ordo plugin first\n/,
  );
  assert.equal(readFileSync(join(shared, 'version'), 'utf8'), '99.0.0');
  assert.equal(existsSync(join(shared, 'hooks', 'git', 'newer')), true);
  assert.equal(existsSync(join(home, '.claude')), false);
  assert.equal(existsSync(join(home, '.gitconfig')), false);
});

test('writes its hooks and version over an older portable stamp', (t) => {
  const { home, installRun } = runInstall(t, 'machine', { arrange: (homeDir) => {
    mkdirSync(join(homeDir, '.yapus', 'ordo'), { recursive: true });
    writeFileSync(join(homeDir, '.yapus', 'ordo', 'version'), '0.0.1');
  } });
  const shared = join(home, '.yapus', 'ordo');

  assert.equal(installRun.status, 0, installRun.stderr);
  assert.equal(readFileSync(join(shared, 'version'), 'utf8'), readPluginVersion(PLUGIN));
  assert.equal(existsSync(join(shared, 'hooks', 'git', 'commit-msg')), true);
  assert.equal(existsSync(join(home, '.claude', 'yapus', 'ordo', 'hooks')), false);
  assert.ok(installRun.stdout.endsWith(
    `Keep the shared hooks in ${ join(shared, 'hooks', 'git') }. To undo the standards, `
    + `remove ${ join(home, '.claude', RULES) }/, ordo's own folder, `
    + `and ${ join(home, '.claude', 'yapus', 'ordo', 'version') }.\n`,
  ));
});
