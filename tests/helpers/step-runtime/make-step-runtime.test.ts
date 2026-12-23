import assert from 'node:assert/strict';
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../hooks/shared/spawn/spawn-with-input.ts';
import {
  getEnvWithoutCompileCache,
} from '../compile-cache/get-env-without-compile-cache.ts';
import { makeStepRuntime } from './make-step-runtime.ts';
import { makeTempDir } from '../make-temp-dir.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', 'hooks');
const PROGRAM = 'group/stub';
const OTHER_PROGRAM = 'group/other';
const MISSING_PROGRAM = 'group/missing';
const CONTRACT_PROGRAM = 'claude/orchestra/contract';
const SUBAGENT_START = JSON.stringify({
  session_id: 's1',
  hook_event_name: 'SubagentStart',
  agent_id: 'a1',
  agent_type: 'orchestra:reader',
});
const SUBPROCESS_TIMEOUT_MS = 10000;

test('answers by the program\'s step through the root with it', (t) => {
  const { withStep } = makeStepRuntime(t, PROGRAM, makeHooks(t));

  const stepRun = runProgram(t, { root: withStep, program: PROGRAM, input: 'call' });

  assert.deepEqual([stepRun.status, stepRun.stdout, stepRun.stderr], [0, 'step', '']);
});

test('answers by Node through the root without the program\'s step', (t) => {
  const { withoutStep } = makeStepRuntime(t, PROGRAM, makeHooks(t));

  const nodeRun = runProgram(t, { root: withoutStep, program: PROGRAM, input: 'call' });

  assert.deepEqual([nodeRun.status, nodeRun.stdout, nodeRun.stderr], [0, 'call', '']);
});

test('keeps the steps of other programs in the root without the program\'s step', (t) => {
  const { withoutStep } = makeStepRuntime(t, PROGRAM, makeHooks(t));

  const otherRun = runProgram(t, { root: withoutStep, program: OTHER_PROGRAM, input: 'call' });

  assert.deepEqual([otherRun.status, otherRun.stdout, otherRun.stderr], [0, 'step', '']);
});

test('refuses a program path that names no directory of the hooks', (t) => {
  const hooks = makeHooks(t);

  assert.throws(() => makeStepRuntime(t, MISSING_PROGRAM, hooks), {
    message: `no missing in ${ join(hooks, 'group') }; name a program that has a shell step`,
  });
});

test('refuses a program whose directory holds no shell step', (t) => {
  const hooks = makeHooks(t);

  rmSync(join(hooks, PROGRAM, 'shell-step.sh'));

  assert.throws(() => makeStepRuntime(t, PROGRAM, hooks), {
    message: `no shell-step.sh in ${ join(hooks, PROGRAM) }; name a program that has a shell step`,
  });
});

test('links the root with the step to the repository hooks', (t) => {
  const { withStep } = makeStepRuntime(t, CONTRACT_PROGRAM);

  assert.equal(realpathSync(join(withStep, 'runtime')), realpathSync(HOOKS));
});

test('runs a repository program through the root without its step as through the hooks', (t) => {
  const { withStep, withoutStep } = makeStepRuntime(t, CONTRACT_PROGRAM);

  const call = { program: CONTRACT_PROGRAM, input: SUBAGENT_START };
  const stepRun = runProgram(t, { ...call, root: withStep });
  const nodeRun = runProgram(t, { ...call, root: withoutStep });

  assert.deepEqual(
    [stepRun.status, nodeRun.status, nodeRun.stdout, nodeRun.stderr],
    [0, 0, stepRun.stdout, stepRun.stderr],
  );
});

// A hooks directory of the repository's run.sh and node check beside two
// programs that echo their stdin, each with a shell step that answers alone.
function makeHooks(t: TestContext): string {
  const hooks = makeTempDir(t);
  const step = '#!/usr/bin/env bash\nset -u\nprintf step\nexit 0\n';
  const echo = "import { text } from 'node:stream/consumers';\n"
    + 'process.stdout.write(await text(process.stdin));\n';

  copyFileSync(join(HOOKS, 'run.sh'), join(hooks, 'run.sh'));
  cpSync(join(HOOKS, 'node-check'), join(hooks, 'node-check'), { recursive: true });

  for (const program of [PROGRAM, OTHER_PROGRAM]) {
    mkdirSync(join(hooks, program), { recursive: true });
    writeFileSync(join(hooks, program, 'main.ts'), echo);
    writeFileSync(join(hooks, program, 'shell-step.sh'), step);
  }

  return hooks;
}

// A plugin root, a program and the stdin it gets.
interface Call {
  readonly root: string;
  readonly program: string;
  readonly input: string;
}

// The program run as a hook command runs it, by bash on the root's run.sh.
// A temporary copy of a program gets no compile cache: no later run would
// read the entries it wrote.
function runProgram(t: TestContext, { root, program, input }: Call) {
  const home = makeTempDir(t);

  return spawnWithInput('bash', [join(root, 'runtime', 'run.sh'), program], {
    encoding: 'utf8',
    env: { ...getEnvWithoutCompileCache(process.env), HOME: home, TMPDIR: home },
    input,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}
