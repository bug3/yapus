import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import { readPlugin } from '../../../../hooks/shared/ordo/read-plugin.ts';
import {
  getEnvWithoutCompileCache,
} from '../../../helpers/compile-cache/get-env-without-compile-cache.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../helpers/run-git.ts';

const PLUGIN = join(import.meta.dirname, '..', '..', '..', '..', 'plugins', 'ordo');
const SUBPROCESS_TIMEOUT_MS = 20000;
const PLUGIN_VERSION = getPluginVersion();
const RULES_PATH = join('rules', 'yapus', 'ordo');
const SETTINGS_PATH = join('.claude', 'settings.local.json');
const STANDARDS_PATTERN = '**/rules/yapus/ordo/**';
const EXCLUDING_SETTINGS = `${ JSON.stringify({ claudeMdExcludes: [STANDARDS_PATTERN] }) }\n`;
const FIRST_RULE = 'actions.md';
const LAST_RULE = 'typescript.md';

// What the check runs against: rules arranges the rules folder of the test's
// Claude Code configuration directory, which is missing unless given;
// settingsText, when given, is the local Claude settings of the project's
// main checkout.
interface Arrangement {
  readonly stamp?: string;
  readonly hooksPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly project?: string;
  readonly listText?: string;
  readonly rules?: (rulesDirectory: string) => void;
  readonly settingsText?: string;
}

// The check's result and the paths the test arranged.
interface CheckRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly listPath: string;
  readonly rulesDirectory: string;
}

test('names /ordo:machine when there is no stamp', (t) => {
  const { stdout } = runCheck(t, { hooksPath: 'own' });

  assert.equal(
    getContext(stdout),
    'yapus ordo is not installed on this machine; tell the person, and run /ordo:machine when they ask.',
  );
});

test('names /ordo:upgrade when the stamp differs from the plugin version', (t) => {
  const { stdout } = runCheck(t, { stamp: '0.0.1', hooksPath: 'own' });

  assert.equal(
    getContext(stdout),
    `yapus ordo 0.0.1 is installed, the plugin is ${ PLUGIN_VERSION }; tell the person, and run /ordo:upgrade when they ask.`,
  );
});

test('names /ordo:upgrade when the global hooks path is unset', (t) => {
  const { stdout } = runCheck(t, { stamp: PLUGIN_VERSION });

  assert.equal(
    getContext(stdout),
    'yapus ordo: the global core.hooksPath is unset; tell the person, and run /ordo:upgrade when they ask.',
  );
});

test('names the conflict without a command when the global hooks path is foreign', (t) => {
  const { stdout } = runCheck(t, { stamp: PLUGIN_VERSION, hooksPath: '/elsewhere/hooks' });

  assert.equal(
    getContext(stdout),
    'yapus ordo: the global core.hooksPath is /elsewhere/hooks, not its own; resolve it by hand.',
  );
});

test('names the conflict without a command when the environment injects a hooks path', (t) => {
  const env = {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.hooksPath',
    GIT_CONFIG_VALUE_0: '/old',
  };
  const { stdout } = runCheck(t, { stamp: PLUGIN_VERSION, hooksPath: 'own', env });

  assert.equal(
    getContext(stdout),
    'yapus ordo: GIT_CONFIG_* sets core.hooksPath in this session; retire that injection by hand.',
  );
});

test('stays silent with the stamp current, its own hooks path and current standards', (t) => {
  const { status, stdout } = runCheck(t, {
    stamp: PLUGIN_VERSION,
    hooksPath: 'own',
    rules: writeStandards,
  });

  assert.deepEqual([status, stdout], [0, '']);
});

test('names /ordo:upgrade when the profile has no standards folder', (t) => {
  const { stdout, rulesDirectory } = runCheck(t, { stamp: PLUGIN_VERSION, hooksPath: 'own' });

  assert.equal(
    getContext(stdout),
    `yapus ordo: this Claude Code profile has no standards in ${ rulesDirectory }; tell the person, and run /ordo:upgrade when they ask.`,
  );
});

test('names each standard the folder lacks, holds changed or holds besides', (t) => {
  const cases = [
    {
      name: 'missing',
      rules: (directory: string) => {
        writeStandards(directory);
        rmSync(join(directory, FIRST_RULE));
        rmSync(join(directory, LAST_RULE));
      },
      named: `missing ${ FIRST_RULE } ${ LAST_RULE }`,
    },
    {
      name: 'changed',
      rules: (directory: string) => {
        writeStandards(directory);
        writeFileSync(join(directory, LAST_RULE), 'a rule the person changed\n');
      },
      named: `changed ${ LAST_RULE }`,
    },
    {
      name: 'left over',
      rules: (directory: string) => {
        writeStandards(directory);
        writeFileSync(join(directory, 'mine.md'), 'a rule of the person\n');
        writeFileSync(join(directory, 'notes.txt'), 'no rule\n');
      },
      named: 'left over mine.md',
    },
    {
      name: 'all three',
      rules: (directory: string) => {
        writeStandards(directory);
        rmSync(join(directory, FIRST_RULE));
        writeFileSync(join(directory, LAST_RULE), 'a rule the person changed\n');
        writeFileSync(join(directory, 'mine.md'), 'a rule of the person\n');
      },
      named: `missing ${ FIRST_RULE }, changed ${ LAST_RULE }, left over mine.md`,
    },
  ];

  const lines = cases.map(({ rules }) => {
    const { stdout, rulesDirectory } = runCheck(t, {
      stamp: PLUGIN_VERSION,
      hooksPath: 'own',
      rules,
    });

    return [getContext(stdout), rulesDirectory];
  });

  assert.deepEqual(
    lines.map(([line]) => line),
    cases.map(({ named }, index) => getDifferLine(lines[index]?.[1] ?? '', named)),
  );
});

test('judges the profile CLAUDE_CONFIG_DIR names after a switch', (t) => {
  const otherConfig = join(makeTempDir(t), 'other');
  const { stdout } = runCheck(t, {
    stamp: PLUGIN_VERSION,
    hooksPath: 'own',
    rules: writeStandards,
    env: { CLAUDE_CONFIG_DIR: otherConfig },
  });

  assert.equal(
    getContext(stdout),
    `yapus ordo: this Claude Code profile has no standards in ${ join(otherConfig, RULES_PATH) }; tell the person, and run /ordo:upgrade when they ask.`,
  );
});

test('names the install\'s refusal when CLAUDE_CONFIG_DIR is relative', (t) => {
  const { stdout } = runCheck(t, {
    stamp: '0.0.1',
    hooksPath: 'own',
    env: { CLAUDE_CONFIG_DIR: 'profile' },
  });

  assert.equal(
    getContext(stdout),
    'yapus ordo: CLAUDE_CONFIG_DIR is profile, not an absolute path; set it to an absolute path, nothing written',
  );
});

test('exits 2 with a one-line error on stderr when the plugin manifest is unreadable', (t) => {
  const { status, stdout, stderr } = runCheck(t, {
    stamp: PLUGIN_VERSION,
    hooksPath: 'own',
    breakManifest: true,
  });

  assert.equal(status, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /^yapus ordo check: crashed: [^\n]*; fix the hook\n$/);
});

test('says ordo is off in a project on the exclusion list', (t) => {
  const project = makeTempRepo(t);
  const listText = JSON.stringify([realpathSync(project)]);
  const { status, stdout } = runCheck(t, {
    stamp: PLUGIN_VERSION,
    hooksPath: 'own',
    project,
    listText,
    settingsText: EXCLUDING_SETTINGS,
  });

  assert.equal(status, 0);
  assert.equal(getContext(stdout), getOffLine(realpathSync(project)));
});

test('says ordo is off in a listed project also when there is no stamp', (t) => {
  const project = makeTempRepo(t);
  const listText = JSON.stringify([realpathSync(project)]);
  const { status, stdout } = runCheck(t, {
    hooksPath: 'own',
    project,
    listText,
    settingsText: EXCLUDING_SETTINGS,
  });

  assert.equal(status, 0);
  assert.equal(getContext(stdout), getOffLine(realpathSync(project)));
});

test('stays silent in a project off the exclusion list', (t) => {
  const listText = JSON.stringify(['/nowhere/other']);
  const { status, stdout } = runCheck(t, {
    stamp: PLUGIN_VERSION,
    hooksPath: 'own',
    project: makeTempRepo(t),
    listText,
    rules: writeStandards,
  });

  assert.deepEqual([status, stdout], [0, '']);
});

test('shows the violation of an exclusion list that is not JSON', (t) => {
  const project = makeTempRepo(t);
  const { status, stdout, listPath } = runCheck(t, {
    stamp: PLUGIN_VERSION,
    hooksPath: 'own',
    project,
    listText: '["/a/one",',
  });

  assert.equal(status, 0);
  assert.equal(
    getContext(stdout),
    `yapus ordo: ${ listPath } is not JSON; ordo stays on in every project until the person fixes the file by hand.`,
  );
});

test('names /ordo:exclude in an excluded project whose settings lack the pattern', (t) => {
  type SettingsCase = Pick<Arrangement, 'settingsText'> & { readonly name: string };

  const cases: readonly SettingsCase[] = [
    { name: 'no settings file' },
    { name: 'no excludes', settingsText: '{"model": "opus"}\n' },
    {
      name: 'the earlier pattern alone',
      settingsText: '{"claudeMdExcludes": ["**/.claude/rules/yapus/ordo/**"]}\n',
    },
  ];

  const lines = cases.map((settings) => {
    const project = makeTempRepo(t);
    const listText = JSON.stringify([realpathSync(project)]);
    const { stdout } = runCheck(t, {
      ...settings,
      stamp: PLUGIN_VERSION,
      hooksPath: 'own',
      project,
      listText,
    });

    return [getContext(stdout), getLackingLine(join(realpathSync(project), SETTINGS_PATH))];
  });

  assert.deepEqual(lines.map(([line]) => line), lines.map(([, expected]) => expected));
});

test('names the main checkout\'s settings when the session runs in a linked worktree', (t) => {
  const project = makeTempRepo(t);
  const worktree = join(makeTempDir(t), 'linked');

  runGit(['commit', '--quiet', '--allow-empty', '-m', 'start'], project);
  runGit(['worktree', 'add', '--quiet', '-b', 'linked', worktree], project);

  const listText = JSON.stringify([realpathSync(project)]);
  const { status, stdout } = runCheck(t, {
    stamp: PLUGIN_VERSION,
    hooksPath: 'own',
    project: worktree,
    listText,
  });

  assert.equal(status, 0);
  assert.equal(getContext(stdout), getLackingLine(join(realpathSync(project), SETTINGS_PATH)));
});

test('names the repair by hand in an excluded project whose settings are not JSON', (t) => {
  const project = makeTempRepo(t);
  const listText = JSON.stringify([realpathSync(project)]);
  const { status, stdout } = runCheck(t, {
    stamp: PLUGIN_VERSION,
    hooksPath: 'own',
    project,
    listText,
    settingsText: '{"claudeMdExcludes": [',
  });

  assert.equal(status, 0);
  assert.equal(
    getContext(stdout),
    `yapus ordo: this project is excluded, but ${ join(realpathSync(project), SETTINGS_PATH) } is not valid JSON; the person fixes it by hand, then runs /ordo:exclude.`,
  );
});

// The line the check shows in a project whose main root is on the list.
function getOffLine(root: string): string {
  const line =
    `yapus ordo is off in this project: ${ root } is in ~/.claude/yapus/ordo/excluded.json, so the ordo standards, the git checks, the dashes check and orchestra's gh form checks do not apply here; run /ordo:include when the person asks.`;

  return line;
}

// The line the check shows in an excluded project whose settings at
// settingsPath lack the pattern.
function getLackingLine(settingsPath: string): string {
  const line =
    `yapus ordo: this project is excluded, but ${ settingsPath } lacks ${ STANDARDS_PATTERN }, so the standards may load here; tell the person, and run /ordo:exclude when they ask.`;

  return line;
}

// The line the check shows when the rules directory differs from the
// standards by what named lists.
function getDifferLine(rulesDirectory: string, named: string): string {
  const line =
    `yapus ordo: ${ rulesDirectory } differs from the standards of ordo ${ PLUGIN_VERSION }: ${ named }; tell the person, and run /ordo:upgrade when they ask, which rewrites the folder; a file the person changed and wants to keep goes outside rules/ first.`;

  return line;
}

// Writes each standard into directory as the install writes it.
function writeStandards(directory: string): void {
  mkdirSync(directory, { recursive: true });

  for (const { fileName, text } of readPlugin(PLUGIN).rules) {
    writeFileSync(join(directory, fileName), text);
  }
}

// Runs the registered command as the harness would, with a copy of the plugin
// as its root and a Claude Code configuration directory of the test's own;
// hooksPath 'own' is the path an install sets; listText, when given, is the
// exclusion list under the test's home.
function runCheck(
  t: TestContext,
  arrangement: Arrangement & { readonly breakManifest?: boolean },
): CheckRun {
  const tempDir = makeTempDir(t);
  const home = join(tempDir, 'home');
  const configDirectory = join(tempDir, 'claude');
  const rulesDirectory = join(configDirectory, RULES_PATH);
  const root = join(tempDir, 'plugin');
  const gitConfig = join(tempDir, 'gitconfig');
  const ownHooksPath = join(home, '.claude', 'yapus', 'ordo', 'hooks', 'git');
  const hooksPath = arrangement.hooksPath === 'own' ? ownHooksPath : arrangement.hooksPath;
  const listPath = join(home, '.claude', 'yapus', 'ordo', 'excluded.json');

  mkdirSync(home);
  copyPlugin(root);
  writeFileSync(
    gitConfig,
    hooksPath === undefined ? '' : `[core]\n\thooksPath = ${ hooksPath }\n`,
  );

  if (arrangement.stamp !== undefined) {
    mkdirSync(join(home, '.claude', 'yapus', 'ordo'), { recursive: true });
    writeFileSync(join(home, '.claude', 'yapus', 'ordo', 'version'), arrangement.stamp);
  }

  if (arrangement.listText !== undefined) {
    mkdirSync(join(home, '.claude', 'yapus', 'ordo'), { recursive: true });
    writeFileSync(listPath, arrangement.listText);
  }

  arrangement.rules?.(rulesDirectory);

  if (arrangement.settingsText !== undefined && arrangement.project !== undefined) {
    mkdirSync(join(arrangement.project, '.claude'), { recursive: true });
    writeFileSync(join(arrangement.project, SETTINGS_PATH), arrangement.settingsText);
  }

  if (arrangement.breakManifest === true) {
    writeFileSync(join(root, '.claude-plugin', 'plugin.json'), '{');
  }

  const sessionEnv = Object.fromEntries(
    Object.entries(getEnvWithoutCompileCache(process.env))
      .filter(([name]) => !name.startsWith('GIT_') && name !== 'CLAUDE_PROJECT_DIR'),
  );
  const projectEnv =
    arrangement.project === undefined ? {} : { CLAUDE_PROJECT_DIR: arrangement.project };
  const commandRun = spawnSync('bash', ['-c', getRegisteredCommand()], {
    encoding: 'utf8',
    env: {
      ...sessionEnv,
      CLAUDE_CONFIG_DIR: configDirectory,
      ...arrangement.env,
      ...projectEnv,
      CLAUDE_PLUGIN_ROOT: root,
      HOME: home,
      GIT_CONFIG_GLOBAL: gitConfig,
    },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  return {
    status: commandRun.status,
    stdout: commandRun.stdout,
    stderr: commandRun.stderr,
    listPath,
    rulesDirectory,
  };
}

// cp -RL resolves every link, as the plugin cache does; the copy must hold none.
function copyPlugin(root: string): void {
  const copyRun = spawnSync('cp', ['-RL', PLUGIN, root], { encoding: 'utf8' });

  assert.equal(copyRun.status, 0, copyRun.stderr);
  assert.deepEqual(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isSymbolicLink())
      .map((entry) => join(entry.parentPath, entry.name)),
    [],
  );
}

// The additionalContext of the SessionStart output, which must be one JSON line.
function getContext(stdout: string): string {
  const output: unknown = JSON.parse(stdout);

  assert.ok(isRecord(output) && isRecord(output.hookSpecificOutput));
  assert.equal(stdout, `${ JSON.stringify(output) }\n`);

  const context = output.hookSpecificOutput.additionalContext;

  assert.equal(typeof context, 'string');

  return String(context);
}

// The command string of the SessionStart entry in hooks.json.
function getRegisteredCommand(): string {
  const hooksText = readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8');
  const checkEntry = /"command": ("(?:[^"\\]|\\.)*ordo\/check(?:[^"\\]|\\.)*")/;
  const commandJson = checkEntry.exec(hooksText)?.[1] ?? '""';
  const command: unknown = JSON.parse(commandJson);

  return typeof command === 'string' ? command : '';
}

// The version in the plugin manifest, which the check compares with the stamp.
function getPluginVersion(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'),
  );

  assert.ok(isRecord(manifest) && typeof manifest.version === 'string');

  return manifest.version;
}
