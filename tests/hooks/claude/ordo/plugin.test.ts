import assert from 'node:assert/strict';
import { execFile, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../hooks/shared/spawn/spawn-with-input.ts';
import { DASHES } from '../../../../hooks/shared/ordo/get-dash-lines.ts';
import {
  getEnvWithoutCompileCache,
} from '../../../helpers/compile-cache/get-env-without-compile-cache.ts';
import { makeListingHome } from '../../../helpers/exclusion/make-listing-home.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../helpers/make-temp-repo.ts';
import {
  makeStepRuntime,
  type StepRuntime,
} from '../../../helpers/step-runtime/make-step-runtime.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const PLUGIN = join(ROOT, 'plugins', 'ordo');
const HOOKS = join(ROOT, 'hooks');
const PROGRAM = 'claude/dashes';
const STEP_FILE = 'shell-step.sh';
const COMMAND = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/dashes';
// Multibyte locales that are not UTF-8, in which a dash's bytes can straddle
// two characters: those this machine has, by the name it lists (glibc lists
// zh_CN.gbk), none without a locale command.
const LOCALES_LISTED = spawnSync('locale', ['-a'], { encoding: 'utf8' });
const INSTALLED_LOCALES: readonly string[] = LOCALES_LISTED.error === undefined
  ? LOCALES_LISTED.stdout.split('\n')
  : [];
const BYTE_SPLIT_LOCALES: readonly string[] = ['zh_cn.gbk', 'zh_cn.gb18030', 'ja_jp.sjis']
  .flatMap((name) => INSTALLED_LOCALES.filter((listed) => listed.toLowerCase() === name));
const STAND_IN_STDERR = 'ran claude/dashes\n';
// Under the step's bound.
const MIDDLE_WRITE_BYTES = 60000;
// The most bytes of a payload the step answers alone.
const STEP_BOUND_BYTES = 65535;
// More than a program's arguments and environment may hold: 1 MiB on macOS,
// 128 KiB for one string on Linux.
const ARGUMENTS_LIMIT_BYTES = 1100 * 1024;
// Text of a Write that no trace may hold.
const PRIVATE_TEXT = 'a private line of the Write';
// The shell options under which a shell traces or exports each assignment.
const PAYLOAD_OPTIONS = ['xtrace', 'allexport'] as const;
const BASH = spawnSync('/bin/sh', ['-c', 'command -v bash'], { encoding: 'utf8' }).stdout.trim();
// A process of root reads every file, so a run.sh it cannot read does not arise.
const isRoot = process.getuid?.() === 0;
const NOT_JSON = 'not json\n';
const NOT_JSON_MESSAGE = 'yapus dashes: cannot judge: stdin is not JSON; '
  + 'the call is blocked until the payload is valid\n';
const OTHER_TOOL_MESSAGE = 'yapus dashes: cannot judge: tool_name "Read" is not one of '
  + 'Write, Edit; the call is blocked until the payload is valid\n';
const CHECK_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/ordo/check "${CLAUDE_PLUGIN_ROOT}"';
const SCOPES_COMMAND = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/ordo/scopes';
const SUBPROCESS_TIMEOUT_MS = 10000;
const MAX_BUFFER_BYTES = 4 * 1024 * 1024;
// The runs of one case over many payloads that run at once.
const POOL_SIZE = 8;
// The size from which a payload runs alone, after the pooled ones: a run of
// 1 MiB can pass the time limit on a loaded machine, and a run beside it
// would add to that load.
const ALONE_BYTES = 60000;
const OTHER_ROOT = '/nowhere/other';
// Sorts before any temporary directory, so a list that ends with it is unsorted.
const INVALID_ORDER_ROOT = '/a/one';
const DASH_FINDING = 'yapus dashes: /r/a.md:1: U+2014; use the ASCII hyphen\n';
const EM_DASH = String.fromCodePoint(0x2014);
const EM_DASH_WRITE = JSON.stringify({
  tool_name: 'Write',
  tool_input: { file_path: '/r/a.md', content: `a ${ EM_DASH } b\n` },
});
// Over the pipe buffer, so a hook that exits without reading it breaks the pipe.
const LARGE_WRITE_BYTES = 1024 * 1024;

// A plugin runtime that run.sh cannot run from: what its directory holds,
// what the environment changes, and the exit of the hook's bash.
interface BrokenRuntime {
  readonly name: string;
  readonly status: number;
  readonly arrange?: (runtime: string) => void;
  readonly env?: (t: TestContext) => NodeJS.ProcessEnv;
  readonly skip?: boolean;
}

const BROKEN_RUNTIMES: readonly BrokenRuntime[] = [
  { name: 'no run.sh', status: 127 },
  {
    name: 'a run.sh that cannot be read',
    status: 126,
    arrange: (runtime) => {
      writeFileSync(join(runtime, 'run.sh'), 'exit 0\n', { mode: 0o000 });
    },
    skip: isRoot,
  },
  { name: 'no bash on PATH', status: 127, env: (t) => ({ PATH: makeTempDir(t) }) },
];

// The repository's run.sh before a stand-in of the dashes program, with and
// without its shell step, and the directory the stand-in records in.
interface StandIn {
  readonly runtime: StepRuntime;
  readonly record: string;
}

// A run of a command: the plugin root, stdin, the variables over the base
// environment, and that base, the test's own unless given.
interface CommandOptions {
  readonly plugin: string;
  readonly stdinText: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly baseEnv?: NodeJS.ProcessEnv;
  // A temporary directory of its own when left out.
  readonly home?: string;
}

type StandInOptions = Omit<CommandOptions, 'baseEnv'>;

// What a run of a command answers: its error, exit, stdout and stderr.
interface CommandRun {
  readonly error?: Error | undefined;
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

test('registers the session check, the scope catalog and the dashes hook', () => {
  const hooks: unknown = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));

  assert.deepEqual(hooks, {
    hooks: {
      SessionStart: [
        {
          matcher: 'startup|resume|clear|compact|fork',
          hooks: [
            { type: 'command', command: CHECK_COMMAND, timeout: 30 },
            { type: 'command', command: SCOPES_COMMAND, timeout: 30 },
          ],
        },
      ],
      PreToolUse: [
        {
          matcher: 'Write|Edit',
          hooks: [{ type: 'command', command: COMMAND, timeout: 10, onFailure: 'block' }],
        },
      ],
    },
  });
});

test('links the plugin runtime to the repository hooks', () => {
  assert.equal(realpathSync(join(PLUGIN, 'runtime')), realpathSync(join(ROOT, 'hooks')));
});

test('exits 2 when the registered command runs on a Write that adds a dash', (t) => {
  const commandRun = runRegisteredCommand(t, makeTempDir(t));

  assert.deepEqual([commandRun.status, commandRun.stderr], [2, DASH_FINDING]);
});

test('exits 0 on a Write that adds a dash in a project on the exclusion list', (t) => {
  const project = makeTempRepo(t);
  const home = makeListingHome(t, [realpathSync(project)]);
  const commandRun = runRegisteredCommand(t, home, { project });

  assert.deepEqual([commandRun.status, commandRun.stderr], [0, '']);
});

test('reads a Write larger than the pipe buffer and exits 0 in a listed project', async (t) => {
  const project = makeTempRepo(t);
  const home = makeListingHome(t, [realpathSync(project)]);
  const content = `${ 'a'.repeat(LARGE_WRITE_BYTES) }${ EM_DASH }\n`;
  const stdinText = JSON.stringify({
    tool_name: 'Write',
    tool_input: { file_path: '/r/a.md', content },
  });
  // Through a pipe, which breaks when the hook ends before it has read it.
  const commandRun = await runCommandAsync(t, COMMAND, {
    plugin: PLUGIN, stdinText, env: { CLAUDE_PROJECT_DIR: project }, home,
  });

  assert.deepEqual([commandRun.error, commandRun.status, commandRun.stderr], [undefined, 0, '']);
});

test('exits 2 on a Write that adds a dash in a project off the exclusion list', (t) => {
  const home = makeListingHome(t, [OTHER_ROOT]);
  const commandRun = runRegisteredCommand(t, home, { project: makeTempRepo(t) });

  assert.deepEqual([commandRun.status, commandRun.stderr], [2, DASH_FINDING]);
});

test('exits 2 with the finding when the project directory does not exist', (t) => {
  const home = makeListingHome(t, [OTHER_ROOT]);
  const commandRun = runRegisteredCommand(t, home, { project: join(makeTempDir(t), 'missing') });

  assert.deepEqual([commandRun.status, commandRun.stderr], [2, DASH_FINDING]);
});

test('exits 2 with the finding in a project when there is no exclusion list', (t) => {
  const commandRun = runRegisteredCommand(t, makeTempDir(t), { project: makeTempRepo(t) });

  assert.deepEqual([commandRun.status, commandRun.stderr], [2, DASH_FINDING]);
});

test('exits 2 with the finding when the exclusion list is invalid', (t) => {
  const project = makeTempRepo(t);
  const home = makeListingHome(t, [realpathSync(project), INVALID_ORDER_ROOT]);
  const commandRun = runRegisteredCommand(t, home, { project });

  assert.deepEqual([commandRun.status, commandRun.stderr], [2, DASH_FINDING]);
});

// The stand-in program blocks, as run.sh does with no Node or one older than
// 24, so a call that adds no dash passes with an install that cannot judge.
test('exits 0 in the shell step, without Node, on a payload with no judged dash', (t) => {
  const payloads = [
    makeWrite('# Notes\n\nRun the tests - all of them.\n'),
    makeWrite('a'.repeat(MIDDLE_WRITE_BYTES)),
    makeWriteOfBytes(STEP_BOUND_BYTES),
    JSON.stringify({
      tool_name: 'Edit',
      tool_input: { file_path: '/r/a.md', old_string: 'a', new_string: 'b - c' },
    }),
    NOT_JSON,
    '',
  ];
  const standIn = makeStandIn(t);

  for (const stdinText of payloads) {
    const stepRun = runStandIn(t, standIn, { plugin: standIn.runtime.withStep, stdinText });

    assert.deepEqual(
      stepRun,
      { error: undefined, status: 0, stdout: '', stderr: '', handed: undefined },
      stdinText.slice(0, 80),
    );
  }
});

test('hands each judged dash, plain or escaped, on to Node byte for byte', async (t) => {
  const payloads = [
    ...getDashPayloads(),
    `${ makeWrite(`a${ EM_DASH }`) }\n\n`,
    `not json ${ EM_DASH }`,
    makeWriteOfBytes(STEP_BOUND_BYTES + 1),
    makeWrite('a'.repeat(LARGE_WRITE_BYTES)),
    makeWrite(`${ 'a'.repeat(LARGE_WRITE_BYTES) }${ EM_DASH }`),
  ];
  // One stand-in to each worker, so no two runs at once share its record.
  const standIns = Array.from({ length: POOL_SIZE }, () => makeStandIn(t));
  const runs = await mapPooled(payloads, standIns, async (stdinText, standIn) => {
    const withStepAnswer = await runStandInAsync(t, standIn, {
      plugin: standIn.runtime.withStep,
      stdinText,
    });
    const withoutStepAnswer = await runStandInAsync(t, standIn, {
      plugin: standIn.runtime.withoutStep,
      stdinText,
    });

    return { stdinText, answers: [withStepAnswer, withoutStepAnswer] };
  });

  for (const { stdinText, answers } of runs) {
    const handedAnswer = {
      error: undefined,
      status: 2,
      stdout: '',
      stderr: STAND_IN_STDERR,
      handed: stdinText,
    };

    assert.deepEqual(answers, [handedAnswer, handedAnswer], stdinText.slice(0, 80));
  }
});

test('answers as the dashes program without its shell step on every Write and Edit', async (t) => {
  const payloads = [
    ...getDashPayloads(),
    makeWrite('# Notes\n\nRun the tests - all of them.\n'),
    makeWrite('a'.repeat(MIDDLE_WRITE_BYTES)),
    makeWrite('a'.repeat(LARGE_WRITE_BYTES)),
    makeWrite(`${ 'a'.repeat(LARGE_WRITE_BYTES) }${ EM_DASH }`),
    makeEdit('b - c'),
    makeEdit(`b ${ EM_DASH } c`),
    `not json ${ EM_DASH }`,
  ];
  const { withStep, withoutStep } = makeStepRuntime(t, PROGRAM);
  const workers = Array.from({ length: POOL_SIZE }, () => undefined);
  const runs = await mapPooled(payloads, workers, async (stdinText) => {
    const getAnswer = async (root: string) => {
      const commandRun = await runCommandAsync(t, COMMAND, { plugin: root, stdinText });

      return [commandRun.error, commandRun.status, commandRun.stdout, commandRun.stderr];
    };

    return { stdinText, answers: [await getAnswer(withStep), await getAnswer(withoutStep)] };
  });

  for (const { stdinText, answers } of runs) {
    assert.deepEqual(answers[0], answers[1], stdinText.slice(0, 80));
  }
});

// Answers the step changes on stdin Claude Code does not send: text that is
// not JSON, or JSON that is not a Write or an Edit, holding no dash.
test('exits 0 on stdin that is not a Write or an Edit and holds no dash', (t) => {
  const payloads = [NOT_JSON, JSON.stringify({ tool_name: 'Read', tool_input: {} })];
  const { withStep, withoutStep } = makeStepRuntime(t, PROGRAM);
  const answers = payloads.map((stdinText) =>
    [withStep, withoutStep].map((root) => {
      const commandRun = runCommand(t, COMMAND, { plugin: root, stdinText });

      return [commandRun.status, commandRun.stderr];
    }));

  assert.deepEqual(answers, [
    [[0, ''], [2, NOT_JSON_MESSAGE]],
    [[0, ''], [2, OTHER_TOOL_MESSAGE]],
  ]);
});

// A p the environment exports would carry the payload into the environment
// of Node, which a payload past the limit of arguments stops from starting.
test('exits 2 with the finding on a large Write that adds a dash with p exported', (t) => {
  const stdinText = makeWrite(`${ 'a'.repeat(ARGUMENTS_LIMIT_BYTES) }${ EM_DASH }`);
  const commandRun = runCommand(t, COMMAND, { plugin: PLUGIN, stdinText, env: { p: 'exported' } });

  assert.deepEqual([commandRun.status, commandRun.stderr], [2, DASH_FINDING]);
});

// In GBK, あ (E3 81 82) before U+05BE (D6 BE) groups as E3 81, 82 D6, BE E3,
// so a shell matching characters misses the dash, and the same holds for the
// backslash of a \u escape after it.
test('hands a judged dash on to Node in a multibyte locale that is not UTF-8', {
  skip: BYTE_SPLIT_LOCALES.length === 0 && 'no such locale installed',
}, (t) => {
  const payloads = [makeWrite('あ־あ'), makeWrite('あ').replace('あ', 'あ\\u2014')];
  const standIn = makeStandIn(t);

  for (const locale of BYTE_SPLIT_LOCALES) {
    for (const stdinText of payloads) {
      const stepRun = runStandIn(t, standIn, {
        plugin: standIn.runtime.withStep,
        stdinText,
        env: { LC_ALL: locale },
      });

      assert.deepEqual(
        [stepRun.status, stepRun.stderr, stepRun.handed],
        [2, STAND_IN_STDERR, stdinText],
        `${ locale } on ${ stdinText }`,
      );
    }
  }
});

test('answers as the dashes program without its shell step in a locale that is not UTF-8', {
  skip: BYTE_SPLIT_LOCALES.length === 0 && 'no such locale installed',
}, (t) => {
  const payloads = [
    makeWrite('あ־あ'),
    makeWrite('あ').replace('あ', 'あ\\u2014'),
    makeWrite('あ - あ'),
    makeWrite(`${ 'あ'.repeat(LARGE_WRITE_BYTES / 3) }${ EM_DASH }`),
  ];
  const { withStep, withoutStep } = makeStepRuntime(t, PROGRAM);

  for (const locale of BYTE_SPLIT_LOCALES) {
    for (const stdinText of payloads) {
      const answers = [withStep, withoutStep].map((root) => {
        const commandRun = runCommand(t, COMMAND, {
          plugin: root,
          stdinText,
          env: { LC_ALL: locale },
        });

        return [commandRun.status, commandRun.stdout, commandRun.stderr];
      });

      assert.deepEqual(answers[0], answers[1], `${ locale } on ${ stdinText.slice(0, 80) }`);
    }
  }
});

test('gives Node the LC_ALL the environment holds, or none', (t) => {
  const standIn = makeStandIn(t);
  const answers = [{}, { LC_ALL: 'POSIX' }].map((env) => {
    runStandIn(t, standIn, { plugin: standIn.runtime.withStep, stdinText: EM_DASH_WRITE, env });

    return readFileSync(join(standIn.record, 'locale'), 'utf8');
  });

  assert.deepEqual(answers, ['none', 'POSIX']);
});

// An exported SHELLOPTS turns xtrace or allexport on in the hook's shell and
// in run.sh, which turns both off before the step reads stdin, so the payload
// reaches no trace, and Node starts with a payload past the limit of
// arguments. Both runs trace the same lines but for the plugin root.
for (const option of PAYLOAD_OPTIONS) {
  test(`answers a large Write that adds a dash as Node with ${ option } exported`, (t) => {
    const stdinText = makeWrite(
      `${ PRIVATE_TEXT }${ 'a'.repeat(ARGUMENTS_LIMIT_BYTES) }${ EM_DASH }`,
    );
    const { withStep, withoutStep } = makeStepRuntime(t, PROGRAM);
    const [stepRun, nodeRun] = [withStep, withoutStep].map((root) => {
      const commandRun = runCommand(t, COMMAND, {
        plugin: root,
        stdinText,
        env: { SHELLOPTS: option },
      });

      return {
        status: commandRun.status,
        stdout: commandRun.stdout,
        stderr: commandRun.stderr.replaceAll(root, '<root>'),
      };
    });
    const stderr = stepRun?.stderr ?? '';

    assert.deepEqual(stepRun, nodeRun);
    assert.deepEqual(
      [stepRun?.status, stepRun?.stdout, stderr.endsWith(DASH_FINDING)],
      [2, '', true],
    );
    assert.equal(stderr.includes(PRIVATE_TEXT), false);
  });
}

// When cat reads part of stdin and fails, the command blocks the call at exit
// 2 with the dashes hook's message for stdin that is not JSON.
test('exits 2 as on stdin that is not JSON when cat reads part of it', (t) => {
  const commandRun = runCommand(t, COMMAND, {
    plugin: PLUGIN,
    stdinText: makeWrite(`${ 'a'.repeat(100) }${ EM_DASH }`),
    env: { PATH: makeShortCatPath(t) },
  });

  assert.deepEqual([commandRun.status, commandRun.stderr], [2, NOT_JSON_MESSAGE]);
});

// When cat reads the first 50 bytes of stdin and fails, Node gets the bytes
// after them, byte for byte.
test('hands Node the stdin after the part cat read before it failed', (t) => {
  const stdinText = makeWrite(`${ 'a'.repeat(100) }${ EM_DASH }`);
  const standIn = makeStandIn(t);
  const stepRun = runStandIn(t, standIn, {
    plugin: standIn.runtime.withStep,
    stdinText,
    env: { PATH: makeShortCatPath(t) },
  });

  assert.deepEqual([stepRun.status, stepRun.handed], [2, stdinText.slice(50)]);
});

test('hands stdin on to Node when no cat is on PATH', (t) => {
  const standIn = makeStandIn(t);
  const stepRun = runStandIn(t, standIn, {
    plugin: standIn.runtime.withStep,
    stdinText: EM_DASH_WRITE,
    env: { PATH: makeNoCatPath(t) },
  });

  // bash names the cat it did not find first.
  assert.deepEqual(
    [stepRun.status, stepRun.handed, stepRun.stderr.endsWith(`: cat: command not found\n${
      STAND_IN_STDERR }`)],
    [2, EM_DASH_WRITE, true],
  );
});

// When run.sh cannot run, the hook's bash fails at every Write and Edit, with
// or without a dash, with its line on stderr. Whether Claude Code blocks the
// call on that exit under onFailure: block is not measured.
for (const broken of BROKEN_RUNTIMES) {
  test(`exits ${ String(broken.status) } on every Write and Edit with ${ broken.name }`, {
    skip: broken.skip === true,
  }, (t) => {
    const payloads = [makeWrite('a - b\n'), EM_DASH_WRITE, makeEdit('b - c')];
    const answers = payloads.map((stdinText) => {
      const commandRun = runBroken(t, broken, stdinText);

      return [commandRun.status, commandRun.stdout, /^[^\n]*bash: [^\n]+\n$/u.test(commandRun.stderr)];
    });
    const brokenAnswer = [broken.status, '', true];

    assert.deepEqual(answers, [brokenAnswer, brokenAnswer, brokenAnswer]);
  });
}

test('passes shellcheck with no findings on its shell step', () => {
  const shellcheckRun = spawnSync('shellcheck', [join(HOOKS, PROGRAM, STEP_FILE)], {
    encoding: 'utf8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([shellcheckRun.status, shellcheckRun.stdout], [0, '']);
});

// A PATH with no cat: links to bash, to the dirname run.sh finds its own
// directory by, and to node alone.
function makeNoCatPath(t: TestContext): string {
  const bin = makeTempDir(t);

  for (const name of ['bash', 'dirname', 'node']) {
    const found = spawnSync('/bin/sh', ['-c', `command -v ${ name }`], { encoding: 'utf8' });

    if (found.status === 0) {
      symlinkSync(found.stdout.trim(), join(bin, name));
    }
  }

  return bin;
}

// A PATH whose first cat copies 50 bytes of its stdin and fails, as a short
// read that ends in an error does, then the PATH of the tests. dd reads one
// byte at a time, so the rest of stdin is left to the next reader.
function makeShortCatPath(t: TestContext): string {
  const bin = makeTempDir(t);

  writeFileSync(join(bin, 'cat'), '#!/bin/sh\ndd bs=1 count=50 2>/dev/null\nexit 1\n', {
    mode: 0o755,
  });

  return `${ bin }:${ process.env.PATH ?? '' }`;
}

// Runs the registered command on stdinText, a Write that adds a dash unless
// given, with home as HOME and project, when given, as the session's project
// directory.
function runRegisteredCommand(
  t: TestContext,
  home: string,
  { project, stdinText = EM_DASH_WRITE }: { project?: string; stdinText?: string } = {},
) {
  const tempDir = makeTempDir(t);
  const sessionEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name !== 'CLAUDE_PROJECT_DIR'),
  );
  const projectEnv = project === undefined ? {} : { CLAUDE_PROJECT_DIR: project };

  return spawnWithInput('bash', ['-c', COMMAND], {
    encoding: 'utf8',
    env: { ...sessionEnv, ...projectEnv, CLAUDE_PLUGIN_ROOT: PLUGIN, HOME: home, TMPDIR: tempDir },
    input: stdinText,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// Runs command under bash on stdinText with plugin as the plugin root and the
// variables of env over baseEnv, the test's own unless given, in a session with
// no project directory, no exclusion list and no LC_ALL but one env gives.
function runCommand(t: TestContext, command: string, run: CommandOptions) {
  return spawnWithInput('bash', ['-c', command], getRunOptions(t, run));
}

// What runCommand answers, without blocking the test's process. Its error is
// one spawnSync gives, as for no bash, the time limit or a full buffer, and
// not the one execFile gives for an exit other than 0.
function runCommandAsync(
  t: TestContext,
  command: string,
  run: CommandOptions,
): Promise<CommandRun> {
  const { input, ...options } = getRunOptions(t, run);

  return new Promise((resolve) => {
    let stdinError: Error | undefined;
    const child = execFile('bash', ['-c', command], options, (error, stdout, stderr) => {
      const runError = error?.killed === true || typeof error?.code === 'string'
        ? error
        : stdinError;

      resolve({ error: runError, status: child.exitCode, stdout, stderr });
    });

    child.stdin?.on('error', (error) => {
      stdinError = error;
    });
    child.stdin?.end(input);
  });
}

// Calls run on each payload under ALONE_BYTES, as many at once as there are
// workers, each call with a worker no other call holds meanwhile, then on each
// larger payload, one at a time with the first worker and beside no other
// run. It waits for every run it started before it fails, and gives the
// answers in the order of the payloads.
async function mapPooled<Worker, Answer>(
  payloads: readonly string[],
  workers: readonly Worker[],
  run: (stdinText: string, worker: Worker) => Promise<Answer>,
): Promise<Answer[]> {
  const answers: Answer[] = [];
  const indexed = [...payloads.entries()];
  const isAlone = ([, stdinText]: readonly [number, string]) =>
    Buffer.byteLength(stdinText) >= ALONE_BYTES;
  const runQueue = async (
    queue: IterableIterator<readonly [number, string]>,
    queueWorkers: readonly Worker[],
  ) => {
    const outcomes = await Promise.allSettled(queueWorkers.map(async (worker) => {
      for (const [index, stdinText] of queue) {
        answers[index] = await run(stdinText, worker);
      }
    }));
    const failure = outcomes.find((outcome) => outcome.status === 'rejected');

    if (failure !== undefined) {
      throw failure.reason;
    }
  };

  await runQueue(indexed.filter((entry) => !isAlone(entry)).values(), workers);
  await runQueue(indexed.filter(isAlone).values(), workers.slice(0, 1));

  return answers;
}

// The options of a run of runCommand: a home and a temporary directory of its
// own, the session's environment and stdinText as stdin.
function getRunOptions(
  t: TestContext,
  { plugin, stdinText, env = {}, baseEnv = process.env, home }: CommandOptions,
) {
  const sessionEnv = Object.fromEntries(
    Object.entries(baseEnv)
      .filter(([name]) => name !== 'CLAUDE_PROJECT_DIR' && name !== 'LC_ALL'),
  );

  return {
    encoding: 'utf8' as const,
    env: {
      ...sessionEnv,
      ...env,
      CLAUDE_PLUGIN_ROOT: plugin,
      HOME: home ?? makeTempDir(t),
      TMPDIR: makeTempDir(t),
    },
    input: stdinText,
    maxBuffer: MAX_BUFFER_BYTES,
    timeout: SUBPROCESS_TIMEOUT_MS,
  };
}

// A hooks directory of the repository's run.sh, its node check and the dashes
// program's shell step beside a stand-in of the program. The stand-in writes
// the stdin it gets to the record directory's ran and its LC_ALL, or none, to
// locale, names its program on stderr and blocks.
function makeStandIn(t: TestContext): StandIn {
  const hooks = makeTempDir(t);
  const record = makeTempDir(t);
  const standIn = "import { writeFileSync } from 'node:fs';\n"
    + "import { buffer } from 'node:stream/consumers';\n"
    + `writeFileSync(${ JSON.stringify(join(record, 'ran')) }, await buffer(process.stdin));\n`
    + `writeFileSync(${ JSON.stringify(join(record, 'locale')) }, process.env.LC_ALL ?? 'none');\n`
    + `process.stderr.write(${ JSON.stringify(STAND_IN_STDERR) });\n`
    + 'process.exitCode = 2;\n';

  symlinkSync(join(HOOKS, 'run.sh'), join(hooks, 'run.sh'));
  symlinkSync(join(HOOKS, 'node-check'), join(hooks, 'node-check'));
  mkdirSync(join(hooks, PROGRAM), { recursive: true });
  writeFileSync(join(hooks, PROGRAM, 'main.ts'), standIn);
  symlinkSync(join(HOOKS, PROGRAM, STEP_FILE), join(hooks, PROGRAM, STEP_FILE));

  return { runtime: makeStepRuntime(t, PROGRAM, hooks), record };
}

// What the command answers with the plugin root given, one of the stand-in's:
// its error, exit, stdout and stderr, and the stdin the stand-in got, which is
// then removed. The temporary program gets no compile cache: no later run
// would read the entries it wrote.
function runStandIn(t: TestContext, standIn: StandIn, run: StandInOptions) {
  return getStandInAnswer(standIn, runCommand(t, COMMAND, {
    ...run,
    baseEnv: getEnvWithoutCompileCache(process.env),
  }));
}

// What runStandIn answers, without blocking the test's process.
async function runStandInAsync(t: TestContext, standIn: StandIn, run: StandInOptions) {
  return getStandInAnswer(standIn, await runCommandAsync(t, COMMAND, {
    ...run,
    baseEnv: getEnvWithoutCompileCache(process.env),
  }));
}

// The answer of a run of the stand-in, with the stdin it got, which is then
// removed from its record.
function getStandInAnswer(standIn: StandIn, commandRun: CommandRun) {
  const handedPath = join(standIn.record, 'ran');
  const handed = existsSync(handedPath) ? readFileSync(handedPath, 'utf8') : undefined;

  rmSync(handedPath, { force: true });

  return {
    error: commandRun.error,
    status: commandRun.status,
    stdout: commandRun.stdout,
    stderr: commandRun.stderr,
    handed,
  };
}

// The registered command run by the path of bash on stdinText with a plugin
// root whose runtime is the broken one.
function runBroken(
  t: TestContext,
  broken: BrokenRuntime,
  stdinText: string,
): SpawnSyncReturns<string> {
  const root = makeTempDir(t);

  mkdirSync(join(root, 'runtime'));
  broken.arrange?.(join(root, 'runtime'));

  return spawnWithInput(BASH, ['-c', COMMAND], {
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: root, ...broken.env?.(t) },
    input: stdinText,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// A Write of content to a markdown file.
function makeWrite(content: string): string {
  return JSON.stringify({ tool_name: 'Write', tool_input: { file_path: '/r/a.md', content } });
}

// A Write of a markdown file whose payload is bytes long, all ASCII.
function makeWriteOfBytes(bytes: number): string {
  return makeWrite('a'.repeat(bytes - makeWrite('').length));
}

// An Edit of a markdown file that writes newString.
function makeEdit(newString: string): string {
  return JSON.stringify({
    tool_name: 'Edit',
    tool_input: { file_path: '/r/a.md', old_string: 'a', new_string: newString },
  });
}

// For each judged dash, a Write that adds it, then the same Write with the
// dash as a JSON escape in lowercase and in uppercase hexadecimal.
function getDashPayloads(): string[] {
  return DASHES.flatMap((codePoint) => {
    const dash = String.fromCodePoint(codePoint);
    const write = makeWrite(`a ${ dash } b\n`);
    const digits = dash.split('').map((unit) => unit.charCodeAt(0).toString(16).padStart(4, '0'));
    const lower = digits.map((unit) => `\\u${ unit }`).join('');
    const upper = digits.map((unit) => `\\u${ unit.toUpperCase() }`).join('');

    return [write, write.replace(dash, lower), write.replace(dash, upper)];
  });
}
