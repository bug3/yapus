import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../hooks/shared/spawn/spawn-with-input.ts';
import {
  getEnvWithoutCompileCache,
} from '../helpers/compile-cache/get-env-without-compile-cache.ts';
import { makeTempDir } from '../helpers/make-temp-dir.ts';

// The path of run.sh as the command gives it, the sandbox's by default, and
// the arguments after the hook name.
interface RunOptions {
  readonly input: string;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly runSh?: string;
  readonly args?: readonly string[];
}

const RUN_SH = join(import.meta.dirname, '..', '..', 'hooks', 'run.sh');
const NODE_CHECK = join(import.meta.dirname, '..', '..', 'hooks', 'node-check');
const STUB = 'stub';
const NAME_RULE =
  'is not segments of lowercase letters and digits joined by /; fix the hook command';
// Moves together with the archive, its checksum and its directory in
// .github/workflows/test.yml; the checksum is the digest of the
// linux.aarch64 archive in `gh release view v<version> --repo
// koalaman/shellcheck --json assets`.
const SHELLCHECK_VERSION = '0.12.0';
const SUBPROCESS_TIMEOUT_MS = 10000;
const NODE_MAJOR = process.versions.node.split('.')[0] ?? '';
const EARLY_FAILURE_LINE = `yapus run.sh: node ${ NODE_MAJOR } failed with exit 1 before its `
  + 'version check; fix what node loads first, such as NODE_OPTIONS\n';
const BASH = getCommandPath('bash');
const NODE = getCommandPath('node');
const DIRNAME = getCommandPath('dirname');
const STEP_FILE = 'shell-step.sh';
// A hook that writes the stdin it got and exits 2 on the stdin block.
const ECHO_HOOK = "import { text } from 'node:stream/consumers';\n"
  + 'const stdin = await text(process.stdin);\n'
  + 'process.stdout.write(stdin);\n'
  + "process.exitCode = stdin === 'block' ? 2 : 0;\n";
// A step that answers alone on the stdin pass and hands any other on to Node.
const HANDING_STEP = '#!/usr/bin/env bash\nset -u\n'
  + 'payload=$(cat && echo .)\n'
  + 'case $payload in pass.) exit 0 ;; esac\n'
  + 'printf \'%s\' "${payload%.}" | start_node "$@"\n'
  + 'exit $?\n';
// Text of a call that no trace and no environment of Node may hold.
const PRIVATE_TEXT = 'a private line of the call';
// A hook that writes which of run.sh's names, functions and the step's
// payload its environment holds, and whether a value holds PRIVATE_TEXT.
const ENVIRONMENT_HOOK = 'const names = ['
  + "'name', 'dir', 'entry', 'node_check', 'started', 'status', 'version', 'major', "
  + "'MINIMUM_MAJOR', 'INSTALL_NODE', 'payload', "
  + "'BASH_FUNC_fail%%', 'BASH_FUNC_start_node%%'];\n"
  + 'process.stdout.write(JSON.stringify([\n'
  + '  Object.keys(process.env).filter((key) => names.includes(key)),\n'
  + `  Object.values(process.env).some((value) => value?.includes('${ PRIVATE_TEXT }')),\n`
  + ']));\n';
// The environment key of a function which that the caller exports.
const CALLER_FUNCTION = 'BASH_FUNC_which%%';
const isRoot = process.getuid?.() === 0;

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
    /yapus run\.sh: hook stub failed with exit 1; tell the person\n$/,
  );
});

test('exits 2 when the hook is killed', (t) => {
  const sandbox = makeSandbox(t, "process.kill(process.pid, 'SIGKILL');\n");

  const entryRun = run(sandbox, STUB, { input: '', env: process.env, cwd: sandbox });

  assert.equal(entryRun.status, 2);
  assert.match(
    entryRun.stderr,
    /yapus run\.sh: hook stub failed with exit 137; tell the person\n$/,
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
  assert.match(entryRun.stderr, /yapus run\.sh: hook stub failed with exit 1; tell the person\n$/);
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

test('answers alone when the shell step of the program exits 0', (t) => {
  const sandbox = makeStepSandbox(t, HANDING_STEP);

  const entryRun = run(sandbox, STUB, { input: 'pass', env: process.env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, '', '']);
});

test('gives Node exit 0 and the bytes a step pipes into start_node', (t) => {
  const sandbox = makeStepSandbox(t, HANDING_STEP);

  const entryRun = run(sandbox, STUB, { input: 'other', env: process.env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, 'other', '']);
});

test('gives Node exit 2 when a step pipes into start_node', (t) => {
  const sandbox = makeStepSandbox(t, HANDING_STEP);

  const entryRun = run(sandbox, STUB, { input: 'block', env: process.env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [2, 'block', '']);
});

test('gives Node stdin untouched when the step ends without reading it', (t) => {
  const sandbox = makeStepSandbox(t, '#!/usr/bin/env bash\nset -u\n:\n');

  const entryRun = run(sandbox, STUB, { input: 'pass', env: process.env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, 'pass', '']);
});

test('gives the step the name and arguments of a run.sh named without a slash', (t) => {
  const sandbox = makeStepSandbox(
    t,
    '#!/usr/bin/env bash\nset -u\nprintf \'%s\' "$name $*"\nexit 0\n',
  );

  const entryRun = run(sandbox, STUB, {
    input: '',
    env: process.env,
    cwd: sandbox,
    runSh: 'run.sh',
    args: ['a', 'b'],
  });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, 'stub a b', '']);
});

test('answers through Node when the step file is missing', (t) => {
  const sandbox = makeSandbox(t, ECHO_HOOK);

  const entryRun = run(sandbox, STUB, { input: 'pass', env: process.env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, 'pass', '']);
});

test('answers through Node when the step file cannot be read', { skip: isRoot }, (t) => {
  const sandbox = makeStepSandbox(t, HANDING_STEP);

  chmodSync(join(sandbox, STUB, STEP_FILE), 0o000);

  const entryRun = run(sandbox, STUB, { input: 'pass', env: process.env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, 'pass', '']);
});

test('answers through Node when the step file is a directory', (t) => {
  const sandbox = makeSandbox(t, ECHO_HOOK);

  mkdirSync(join(sandbox, STUB, STEP_FILE));

  const entryRun = run(sandbox, STUB, { input: 'pass', env: process.env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, 'pass', '']);
});

test('answers through Node when the step file is a broken link', (t) => {
  const sandbox = makeSandbox(t, ECHO_HOOK);

  symlinkSync('missing.sh', join(sandbox, STUB, STEP_FILE));

  const entryRun = run(sandbox, STUB, { input: 'pass', env: process.env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, 'pass', '']);
});

// A function the caller exports, as some Linux distributions export which,
// reaches Node through bash and is no name of run.sh.
test('exports no name of run.sh and no payload to Node under an exported allexport', (t) => {
  const sandbox = makeStepSandbox(t, HANDING_STEP, ENVIRONMENT_HOOK);
  const env = { ...process.env, SHELLOPTS: 'allexport', [CALLER_FUNCTION]: '() {  :\n}' };

  const entryRun = run(sandbox, STUB, { input: PRIVATE_TEXT, env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, '[[],false]', '']);
});

test('traces only its first line and no payload under an exported xtrace', (t) => {
  const sandbox = makeStepSandbox(t, HANDING_STEP);
  const env = { ...process.env, SHELLOPTS: 'xtrace', PS4: '+ ' };

  const entryRun = run(sandbox, STUB, { input: PRIVATE_TEXT, env, cwd: sandbox });

  assert.deepEqual(
    [entryRun.status, entryRun.stdout, entryRun.stderr],
    [0, PRIVATE_TEXT, '+ set -u\n'],
  );
});

test('answers alone by the step under POSIXLY_CORRECT', (t) => {
  const sandbox = makeStepSandbox(t, HANDING_STEP);
  const env = { ...process.env, POSIXLY_CORRECT: '1' };

  const entryRun = run(sandbox, STUB, { input: 'pass', env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, '', '']);
});

test('hands the bytes of the step on to Node under POSIXLY_CORRECT', (t) => {
  const sandbox = makeStepSandbox(t, HANDING_STEP);
  const env = { ...process.env, POSIXLY_CORRECT: '1' };

  const entryRun = run(sandbox, STUB, { input: 'other', env, cwd: sandbox });

  assert.deepEqual([entryRun.status, entryRun.stdout, entryRun.stderr], [0, 'other', '']);
});

test('reads the BASH_ENV file on a call the step answers alone', (t) => {
  const sandbox = makeStepSandbox(t, HANDING_STEP);
  const bashEnv = join(sandbox, 'bash-env.sh');
  const env = { ...process.env, BASH_ENV: bashEnv };

  writeFileSync(bashEnv, "printf 'read BASH_ENV\\n' >&2\n");

  const entryRun = run(sandbox, STUB, { input: 'pass', env, cwd: sandbox });

  assert.deepEqual(
    [entryRun.status, entryRun.stdout, entryRun.stderr],
    [0, '', 'read BASH_ENV\n'],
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

// A sandbox whose stub hook, ECHO_HOOK unless given, has the shell step given.
function makeStepSandbox(t: TestContext, step: string, stubSource = ECHO_HOOK): string {
  const sandbox = makeSandbox(t, stubSource);

  writeFileSync(join(sandbox, STUB, STEP_FILE), step);

  return sandbox;
}

// HOME and TMPDIR stay in the sandbox, the test's own directory. The hook runs
// from the sandbox's copy, so it gets no compile cache: no later run would read
// the entries it wrote.
function run(sandbox: string, hookName: string, options: RunOptions) {
  const { input, env, cwd, runSh = join(sandbox, 'run.sh'), args = [] } = options;

  return spawnWithInput(
    BASH,
    [runSh, hookName, ...args],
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
