import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getEnvWithoutCompileCache,
} from '../helpers/compile-cache/get-env-without-compile-cache.ts';
import { makeTempDir } from '../helpers/make-temp-dir.ts';

interface RunOptions {
  readonly input: string;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
}

const RUN_SH = join(import.meta.dirname, '..', '..', 'hooks', 'run.sh');
const NODE_CHECK = join(import.meta.dirname, '..', '..', 'hooks', 'node-check');
const STUB = 'stub';
const NAME_RULE =
  'is not segments of lowercase letters and digits joined by /; fix the hook command';
const SHELLCHECK_VERSION = '0.12.0';
const SUBPROCESS_TIMEOUT_MS = 10000;
const NODE_MAJOR = process.versions.node.split('.')[0] ?? '';
const EARLY_FAILURE_LINE = `yapus run.sh: node ${ NODE_MAJOR } failed with exit 1 before its `
  + 'version check; fix what node loads first, such as NODE_OPTIONS\n';
const BASH = getCommandPath('bash');
const NODE = getCommandPath('node');
const DIRNAME = getCommandPath('dirname');
const CACHE = 'node-compile-cache';
const NO_CACHE = 'none\nunset\nunset';
// Prints, a line each, where Node keeps this process's compile cache, the
// hook's own NODE_COMPILE_CACHE and the one a node the hook starts sees.
const CACHE_STUB = [
  "import { execFileSync } from 'node:child_process';",
  "import { getCompileCacheDir } from 'node:module';",
  "const variable = 'process.env.NODE_COMPILE_CACHE ?? \"unset\"';",
  "const child = execFileSync(process.execPath, ['-p', variable], { encoding: 'utf8' });",
  'const own = process.env.NODE_COMPILE_CACHE ?? "unset";',
  "process.stdout.write(`${ getCompileCacheDir() ?? 'none' }\\n${ own }\\n${ child.trim() }`);",
  '',
].join('\n');

// Names in the test's own environment that would choose, refuse or bar a
// compile cache for the hook.
const CACHE_NAMES: readonly string[] = [
  'CLAUDE_PLUGIN_DATA',
  'NODE_DISABLE_COMPILE_CACHE',
  'YAPUS_NODE_COMPILE_CACHE',
];

// The test's own environment with none of them and no compile cache: the hook
// runs from the sandbox's copy, and a cache it kept would hold entries no
// later run reads.
const ENV: Readonly<NodeJS.ProcessEnv> = Object.fromEntries(
  Object.entries(getEnvWithoutCompileCache(process.env))
    .filter(([name]) => !CACHE_NAMES.includes(name)),
);

test('exits 0 and passes stdin through when the hook passes', (t) => {
  const sandbox = makeSandbox(
    t,
    "import { text } from 'node:stream/consumers';\nprocess.stdout.write(await text(process.stdin));\n",
  );

  const entryRun = run(sandbox, STUB, { input: '{"a":1}', env: ENV, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, '{"a":1}', '']);
});

test('exits 2 with no message of its own when the hook exits 2', (t) => {
  const sandbox = makeSandbox(t, 'process.exit(2);\n');

  const entryRun = run(sandbox, STUB, { input: '', env: ENV, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stderr], [2, '']);
});

test('exits 2 and names the exit when the hook throws', (t) => {
  const sandbox = makeSandbox(t, "throw new Error('boom');\n");

  const entryRun = run(sandbox, STUB, { input: '', env: ENV, cwd: sandbox });

  assert.equal(entryRun.status, 2);
  assert.match(
    entryRun.stderr,
    /yapus run\.sh: hook stub failed with exit 1; fix the hook\n$/,
  );
});

test('exits 2 when the hook is killed', (t) => {
  const sandbox = makeSandbox(t, "process.kill(process.pid, 'SIGKILL');\n");

  const entryRun = run(sandbox, STUB, { input: '', env: ENV, cwd: sandbox });

  assert.equal(entryRun.status, 2);
  assert.match(
    entryRun.stderr,
    /yapus run\.sh: hook stub failed with exit 137; fix the hook\n$/,
  );
});

test('finds its hook when started from another directory', (t) => {
  const sandbox = makeSandbox(t, '');

  const entryRun = run(sandbox, STUB, { input: '', env: ENV, cwd: '/' });

  assert.deepEqual([entryRun.status, entryRun.stderr], [0, '']);
});

test('runs the hook at a name of segments joined by a slash', (t) => {
  const sandbox = makeSandbox(t, '');

  mkdirSync(join(sandbox, 'group', STUB), { recursive: true });
  writeFileSync(join(sandbox, 'group', STUB, 'main.ts'), "process.stdout.write('nested');\n");

  const entryRun = run(sandbox, `group/${ STUB }`, { input: '', env: ENV, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, 'nested', '']);
});

test('exits 2 when the hook name is not segments of lowercase letters and digits', (t) => {
  const sandbox = makeSandbox(t, '');

  const entryRun = run(sandbox, '../stub', { input: '', env: ENV, cwd: sandbox });

  assert.deepEqual(
    [entryRun.status, entryRun.stderr],
    [2, `yapus run.sh: hook name ../stub ${ NAME_RULE }\n`],
  );
});

test('exits 2 when the hook name has an empty segment or an outer slash', (t) => {
  const sandbox = makeSandbox(t, '');
  const names = ['group//stub', '/stub', 'stub/'];

  const entryRuns = names.map((name) => run(sandbox, name, {
    input: '',
    env: ENV,
    cwd: sandbox,
  }));

  assert.deepEqual(
    entryRuns.map(({ status, stderr }) => [status, stderr]),
    names.map((name) => [2, `yapus run.sh: hook name ${ name } ${ NAME_RULE }\n`]),
  );
});

test('keeps the message on one line when the hook name holds a line feed', (t) => {
  const sandbox = makeSandbox(t, '');

  const entryRun = run(sandbox, 'bad\nname', { input: '', env: ENV, cwd: sandbox });

  assert.deepEqual(
    [entryRun.status, entryRun.stderr],
    [2, `yapus run.sh: hook name $'bad\\nname' ${ NAME_RULE }\n`],
  );
});

test('exits 2 when no hook has the name', (t) => {
  const sandbox = makeSandbox(t, '');

  const entryRun = run(sandbox, 'other', { input: '', env: ENV, cwd: sandbox });

  assert.equal(entryRun.status, 2);
  assert.match(entryRun.stderr, /^yapus run\.sh: no hook at .*\/other\/main\.ts; fix the hook command\n$/);
});

test('exits 2 naming the node check when it is missing', (t) => {
  const sandbox = makeSandbox(t, '');

  rmSync(join(sandbox, 'node-check'), { recursive: true });

  const entryRun = run(sandbox, STUB, { input: '', env: ENV, cwd: sandbox });

  assert.equal(entryRun.status, 2);
  assert.match(
    entryRun.stderr,
    /^yapus run\.sh: no readable node check at .*\/node-check\/main\.ts; reinstall it\n$/,
  );
});

test('exits 2 with an install line when node is missing', (t) => {
  const sandbox = makeSandbox(t, '');
  const env = makeEnvWithoutNode(sandbox);

  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.deepEqual(
    [entryRun.status, entryRun.stderr],
    [2, 'yapus run.sh: node not found; install Node 24 or newer\n'],
  );
});

test('exits 2 with an install line when node cannot report its version', (t) => {
  const sandbox = makeSandbox(t, '');
  const env = makeEnvWithNode(sandbox, '#!/bin/sh\nexit 1\n');

  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.deepEqual(
    [entryRun.status, entryRun.stderr],
    [2, 'yapus run.sh: node did not report its version; install Node 24 or newer\n'],
  );
});

test('exits 2 with an install line when node reports a version that is not a number', (t) => {
  const sandbox = makeSandbox(t, '');
  const env = makeEnvWithNodeVersion(sandbox, 'v24.0.0');

  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.deepEqual(
    [entryRun.status, entryRun.stderr],
    [2, "yapus run.sh: node reported version 'v24'; install Node 24 or newer\n"],
  );
});

test('exits 2 with an install line when node is older than 24', (t) => {
  const sandbox = makeSandbox(t, '');
  const env = makeEnvWithNodeVersion(sandbox, '22.18.0');

  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.deepEqual(
    [entryRun.status, entryRun.stderr],
    [2, 'yapus run.sh: node 22 found; install Node 24 or newer\n'],
  );
});

test('runs no hook when node is older than 24', (t) => {
  const sandbox = makeSandbox(t, "process.stdout.write('ran');\n");
  const env = makeEnvWithNodeVersion(sandbox, '22.18.0');

  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout], [2, '']);
});

test('exits 2 with no install line when a NODE_OPTIONS require fails before the check', (t) => {
  const sandbox = makeSandbox(t, '');
  const env = { ...ENV, NODE_OPTIONS: `--require=${ join(sandbox, 'missing.cjs') }` };

  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.equal(entryRun.status, 2);
  assert.ok(entryRun.stderr.endsWith(EARLY_FAILURE_LINE), entryRun.stderr);
});

test('exits 2 naming the version when a node older than 24 fails before the check', (t) => {
  const sandbox = makeSandbox(t, '');
  const env = makeEnvWithNode(
    sandbox,
    '#!/bin/sh\nif [ "$1" = -p ]; then echo 20.19.0; exit 0; fi\nexit 1\n',
  );

  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.deepEqual(
    [entryRun.status, entryRun.stderr],
    [2, 'yapus run.sh: node 20 found; install Node 24 or newer\n'],
  );
});

test('exits 2 and names the exit when a NODE_OPTIONS import fails after the check', (t) => {
  const sandbox = makeSandbox(t, '');
  const env = { ...ENV, NODE_OPTIONS: `--import=${ join(sandbox, 'missing.mjs') }` };

  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.equal(entryRun.status, 2);
  assert.match(entryRun.stderr, /yapus run\.sh: hook stub failed with exit 1; fix the hook\n$/);
});

test('leaves the hook no pipe at descriptor 3, which a child of the hook could hold', (t) => {
  const sandbox = makeSandbox(
    t,
    "import { fstatSync } from 'node:fs';\nlet seen = 'no pipe';\n"
      + "try { seen = fstatSync(3).isFIFO() ? 'pipe' : seen; } catch {}\n"
      + 'process.stdout.write(seen);\n',
  );

  const entryRun = run(sandbox, STUB, { input: '', env: ENV, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout], [0, 'no pipe']);
});

test('keeps node\'s compile cache in the plugin data directory', (t) => {
  const sandbox = makeSandbox(t, CACHE_STUB);
  const dataDir = join(sandbox, 'data');

  mkdirSync(dataDir);

  const env = { ...ENV, CLAUDE_PLUGIN_DATA: dataDir };
  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });
  const [cacheDir = ''] = entryRun.stdout.split('\n');

  assert.deepEqual(
    [entryRun.status, entryRun.stderr, dirname(cacheDir)],
    [0, '', join(dataDir, CACHE)],
  );
});

test('leaves the compile cache out of the environment of the hook and its children', (t) => {
  const sandbox = makeSandbox(t, CACHE_STUB);
  const dataDir = join(sandbox, 'data');

  mkdirSync(dataDir);

  const env = { ...ENV, CLAUDE_PLUGIN_DATA: dataDir };
  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.deepEqual(entryRun.stdout.split('\n').slice(1), ['unset', 'unset']);
});

test('keeps no compile cache when the plugin data directory is relative', (t) => {
  const sandbox = makeSandbox(t, CACHE_STUB);

  mkdirSync(join(sandbox, 'data'));

  const env = { ...ENV, CLAUDE_PLUGIN_DATA: 'data' };
  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.deepEqual(
    [entryRun.status, entryRun.stdout, existsSync(join(sandbox, 'data', CACHE))],
    [0, NO_CACHE, false],
  );
});

test('keeps no compile cache when the plugin data directory does not exist', (t) => {
  const sandbox = makeSandbox(t, CACHE_STUB);
  const dataDir = join(sandbox, 'data');

  const env = { ...ENV, CLAUDE_PLUGIN_DATA: dataDir };
  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, existsSync(dataDir)], [0, NO_CACHE, false]);
});

test('keeps the compile cache the caller set', (t) => {
  const sandbox = makeSandbox(t, CACHE_STUB);
  const dataDir = join(sandbox, 'data');
  const own = join(sandbox, 'own');

  mkdirSync(dataDir);

  const env = { ...ENV, CLAUDE_PLUGIN_DATA: dataDir, NODE_COMPILE_CACHE: own };
  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });
  const [cacheDir = '', ...variables] = entryRun.stdout.split('\n');

  assert.deepEqual(
    [dirname(cacheDir), variables, existsSync(join(dataDir, CACHE))],
    [own, [own, own], false],
  );
});

test('keeps no compile cache when the caller turned it off', (t) => {
  const sandbox = makeSandbox(t, CACHE_STUB);
  const dataDir = join(sandbox, 'data');

  mkdirSync(dataDir);

  const env = { ...ENV, CLAUDE_PLUGIN_DATA: dataDir, NODE_DISABLE_COMPILE_CACHE: '1' };
  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.deepEqual(
    [entryRun.status, entryRun.stdout, existsSync(join(dataDir, CACHE))],
    [0, NO_CACHE, false],
  );
});

test('runs the hook as before when the compile cache cannot be made', (t) => {
  const sandbox = makeSandbox(t, "process.stdout.write('ran');\n");
  const dataDir = join(sandbox, 'data');

  mkdirSync(dataDir);
  writeFileSync(join(dataDir, CACHE), '');

  const env = { ...ENV, CLAUDE_PLUGIN_DATA: dataDir };
  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, 'ran', '']);
});

test('keeps no compile cache in a run.sh a command of the hook starts', (t) => {
  const sandbox = makeSandbox(
    t,
    "import { execFileSync } from 'node:child_process';\n"
      + "import { join } from 'node:path';\n"
      + "const runSh = join(import.meta.dirname, '..', 'run.sh');\n"
      + "process.stdout.write(execFileSync('bash', [runSh, 'inner'], { encoding: 'utf8' }));\n",
  );
  const dataDir = join(sandbox, 'data');

  mkdirSync(dataDir);
  mkdirSync(join(sandbox, 'inner'));
  writeFileSync(join(sandbox, 'inner', 'main.ts'), CACHE_STUB);

  const env = { ...ENV, CLAUDE_PLUGIN_DATA: dataDir };
  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, NO_CACHE, '']);
});

test('keeps a compile cache the caller set at the plugin data directory\'s own path', (t) => {
  const sandbox = makeSandbox(t, CACHE_STUB);
  const dataDir = join(sandbox, 'data');
  const own = join(dataDir, CACHE);

  mkdirSync(dataDir);

  const env = { ...ENV, CLAUDE_PLUGIN_DATA: dataDir, NODE_COMPILE_CACHE: own };
  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.deepEqual(entryRun.stdout.split('\n').slice(1), [own, own]);
});

test('keeps no compile cache when the caller set an empty one', (t) => {
  const sandbox = makeSandbox(t, CACHE_STUB);
  const dataDir = join(sandbox, 'data');

  mkdirSync(dataDir);

  const env = { ...ENV, CLAUDE_PLUGIN_DATA: dataDir, NODE_COMPILE_CACHE: '' };
  const entryRun = run(sandbox, STUB, { input: '', env, cwd: sandbox });

  assert.deepEqual(
    [entryRun.status, entryRun.stdout, existsSync(join(dataDir, CACHE))],
    [0, 'none\n\n', false],
  );
});

test('finds shellcheck at the pinned version', () => {
  const shellcheckRun = spawnSync('shellcheck', ['--version'], {
    encoding: 'utf8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.equal(shellcheckRun.error, undefined, `install shellcheck ${ SHELLCHECK_VERSION }`);
  assert.match(
    shellcheckRun.stdout,
    new RegExp(`version: ${ SHELLCHECK_VERSION.replaceAll('.', '\\.') }\n`),
    `install shellcheck ${ SHELLCHECK_VERSION }`,
  );
});

test('passes shellcheck with no findings', () => {
  const shellcheckRun = spawnSync('shellcheck', [RUN_SH], {
    encoding: 'utf8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([shellcheckRun.status, shellcheckRun.stdout], [0, '']);
});

function getCommandPath(command: string): string {
  return execFileSync('/bin/sh', ['-c', `command -v ${ command }`], {
    encoding: 'utf8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  }).trim();
}

// A temporary copy of run.sh and its preload beside one stub hook.
function makeSandbox(t: TestContext, stubSource: string): string {
  const sandbox = makeTempDir(t);

  copyFileSync(RUN_SH, join(sandbox, 'run.sh'));
  cpSync(NODE_CHECK, join(sandbox, 'node-check'), { recursive: true });
  mkdirSync(join(sandbox, STUB));
  writeFileSync(join(sandbox, STUB, 'main.ts'), stubSource);

  return sandbox;
}

// HOME and TMPDIR stay in the sandbox, the test's own directory.
function run(sandbox: string, hookName: string, { input, env, cwd }: RunOptions) {
  return spawnSync(
    BASH,
    [join(sandbox, 'run.sh'), hookName],
    {
      cwd,
      encoding: 'utf8',
      env: { ...env, HOME: sandbox, TMPDIR: sandbox },
      input,
      timeout: SUBPROCESS_TIMEOUT_MS,
    },
  );
}

// An environment whose PATH holds dirname and a stub node script.
function makeEnvWithNode(sandbox: string, nodeScript: string): NodeJS.ProcessEnv {
  const env = makeEnvWithoutNode(sandbox);

  writeFileSync(join(sandbox, 'bin', 'node'), nodeScript, { mode: 0o755 });

  return env;
}

// An environment whose PATH holds dirname and a node that runs the real one
// with process.versions.node set to version before anything else loads.
function makeEnvWithNodeVersion(sandbox: string, version: string): NodeJS.ProcessEnv {
  const preload = join(sandbox, 'fake-version.cjs');

  writeFileSync(
    preload,
    `Object.defineProperty(process.versions, 'node', { value: ${ JSON.stringify(version) } });\n`,
  );

  return makeEnvWithNode(sandbox, `#!/bin/sh\nexec '${ NODE }' --require '${ preload }' "$@"\n`);
}

// An environment whose PATH holds dirname and no node.
function makeEnvWithoutNode(sandbox: string): NodeJS.ProcessEnv {
  const bin = join(sandbox, 'bin');

  mkdirSync(bin);
  symlinkSync(DIRNAME, join(bin, 'dirname'));

  return { ...ENV, PATH: bin };
}
