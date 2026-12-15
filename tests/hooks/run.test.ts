import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

test('exits 0 and passes stdin through when the hook passes', (t) => {
  const sandbox = makeSandbox(
    t,
    "import { text } from 'node:stream/consumers';\nprocess.stdout.write(await text(process.stdin));\n",
  );

  const entryRun = run(sandbox, STUB, { input: '{"a":1}', env: process.env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, '{"a":1}', '']);
});

test('exits 2 with no message of its own when the hook exits 2', (t) => {
  const sandbox = makeSandbox(t, 'process.exit(2);\n');

  const entryRun = run(sandbox, STUB, { input: '', env: process.env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stderr], [2, '']);
});

test('exits 2 and names the exit when the hook throws', (t) => {
  const sandbox = makeSandbox(t, "throw new Error('boom');\n");

  const entryRun = run(sandbox, STUB, { input: '', env: process.env, cwd: sandbox });

  assert.equal(entryRun.status, 2);
  assert.match(
    entryRun.stderr,
    /yapus run\.sh: hook stub failed with exit 1; fix the hook\n$/,
  );
});

test('exits 2 when the hook is killed', (t) => {
  const sandbox = makeSandbox(t, "process.kill(process.pid, 'SIGKILL');\n");

  const entryRun = run(sandbox, STUB, { input: '', env: process.env, cwd: sandbox });

  assert.equal(entryRun.status, 2);
  assert.match(
    entryRun.stderr,
    /yapus run\.sh: hook stub failed with exit 137; fix the hook\n$/,
  );
});

test('finds its hook when started from another directory', (t) => {
  const sandbox = makeSandbox(t, '');

  const entryRun = run(sandbox, STUB, { input: '', env: process.env, cwd: '/' });

  assert.deepEqual([entryRun.status, entryRun.stderr], [0, '']);
});

test('runs the hook at a name of segments joined by a slash', (t) => {
  const sandbox = makeSandbox(t, '');

  mkdirSync(join(sandbox, 'group', STUB), { recursive: true });
  writeFileSync(join(sandbox, 'group', STUB, 'main.ts'), "process.stdout.write('nested');\n");

  const entryRun = run(sandbox, `group/${ STUB }`, { input: '', env: process.env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, 'nested', '']);
});

test('exits 2 when the hook name is not segments of lowercase letters and digits', (t) => {
  const sandbox = makeSandbox(t, '');

  const entryRun = run(sandbox, '../stub', { input: '', env: process.env, cwd: sandbox });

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
    env: process.env,
    cwd: sandbox,
  }));

  assert.deepEqual(
    entryRuns.map(({ status, stderr }) => [status, stderr]),
    names.map((name) => [2, `yapus run.sh: hook name ${ name } ${ NAME_RULE }\n`]),
  );
});

test('keeps the message on one line when the hook name holds a line feed', (t) => {
  const sandbox = makeSandbox(t, '');

  const entryRun = run(sandbox, 'bad\nname', { input: '', env: process.env, cwd: sandbox });

  assert.deepEqual(
    [entryRun.status, entryRun.stderr],
    [2, `yapus run.sh: hook name $'bad\\nname' ${ NAME_RULE }\n`],
  );
});

test('exits 2 when no hook has the name', (t) => {
  const sandbox = makeSandbox(t, '');

  const entryRun = run(sandbox, 'other', { input: '', env: process.env, cwd: sandbox });

  assert.equal(entryRun.status, 2);
  assert.match(entryRun.stderr, /^yapus run\.sh: no hook at .*\/other\/main\.ts; fix the hook command\n$/);
});

test('exits 2 naming the node check when it is missing', (t) => {
  const sandbox = makeSandbox(t, '');

  rmSync(join(sandbox, 'node-check'), { recursive: true });

  const entryRun = run(sandbox, STUB, { input: '', env: process.env, cwd: sandbox });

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
  const env = { ...process.env, NODE_OPTIONS: `--require=${ join(sandbox, 'missing.cjs') }` };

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
  const env = { ...process.env, NODE_OPTIONS: `--import=${ join(sandbox, 'missing.mjs') }` };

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

  const entryRun = run(sandbox, STUB, { input: '', env: process.env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout], [0, 'no pipe']);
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

// HOME and TMPDIR stay in the sandbox, the test's own directory. The hook runs
// from the sandbox's copy, so it gets no compile cache: no later run would read
// the entries it wrote.
function run(sandbox: string, hookName: string, { input, env, cwd }: RunOptions) {
  return spawnSync(
    BASH,
    [join(sandbox, 'run.sh'), hookName],
    {
      cwd,
      encoding: 'utf8',
      env: { ...getEnvWithoutCompileCache(env), HOME: sandbox, TMPDIR: sandbox },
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

  return { ...process.env, PATH: bin };
}
