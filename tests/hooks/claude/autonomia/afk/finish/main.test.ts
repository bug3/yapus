import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { type AfkRun, makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';
import { writeFinish } from './write-finish.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const ENTRY = join(HOOKS, 'claude/autonomia/afk/finish/main.ts');
const SUBPROCESS_TIMEOUT_MS = 30000;
// Well below the 30 s the command sleeps, so a command left running fails.
const WAIT_MS = 10000;
const POLL_MS = 50;
const PREFIX = 'yapus autonomia afk finish: ';
const PLAN = '2026-11/some-topic';
// A line of an item the guard kept from running as a file of the run, read
// as its id and "run file".
const RUN_FILE = /^(F\d+) guarded, not run: \S+ is a file of the run, .*$/u;
const ONE_ITEM = {
  items: [{ id: 'F1', text: 'x', check: { kind: 'command', command: 'true' } }],
  fences: [],
};

test('exits 0 and prints the items when every item passes or is held', (t) => {
  const run = makeAfkRun(t);

  writeFinish(run, {
    items: [
      { id: 'F1', text: 'passes', check: { kind: 'command', command: 'true' } },
      { id: 'F2', text: 'pushes', check: { kind: 'command', command: 'git push' } },
    ],
    fences: [],
  }, [
    { kind: 'skip', guard: 'others', command: 'git push', reason: 'r' },
    { kind: 'hold', item: 'F2', row: 1 },
  ]);

  assert.deepEqual(runFinish([run.dataDir, run.sessionId]), {
    status: 0,
    stdout: 'F1 pass\nF2 held\n2 of 2 items pass or are held\n',
    stderr: '',
  });
});

test('exits 2 and prints the items when an item fails', (t) => {
  const run = makeAfkRun(t);

  writeFinish(run, {
    items: [
      { id: 'F1', text: 'passes', check: { kind: 'command', command: 'true' } },
      { id: 'F2', text: 'fails', check: { kind: 'command', command: 'echo no >&2; exit 1' } },
    ],
    fences: [],
  });

  assert.deepEqual(runFinish([run.dataDir, run.sessionId]), {
    status: 2,
    stdout: 'F1 pass\nF2 fail, exit 1\n    no\n1 of 2 items pass or are held\n',
    stderr: '',
  });
});

test('exits 2 naming the cause for each refused form, running nothing', (t) => {
  const pass = { kind: 'command', command: 'touch ran' };
  const cases = [
    [[], 'finish.json has no item; add the items that say when the work is done'],
    [
      [{ id: 'F1', text: 'x', check: { ...pass, limitSeconds: 1801 } }],
      'F1 has limitSeconds 1801; give a command item 1 to 1800 seconds',
    ],
    [
      [
        { id: 'F1', text: 'x', check: { ...pass, limitSeconds: 1000 } },
        { id: 'F2', text: 'y', check: { ...pass, limitSeconds: 1000 } },
      ],
      'the limitSeconds of the command items add up to 2000; keep the sum at most 1800 seconds',
    ],
  ] as const;

  for (const [items, cause] of cases) {
    const run = makeAfkRun(t);

    writeFinish(run, { items, fences: [] });
    assert.deepEqual(runFinish([run.dataDir, run.sessionId]), {
      status: 2,
      stdout: '',
      stderr: `${ PREFIX }${ cause }\n`,
    });
    assert.equal(existsSync(join(run.projectRoot, 'ran')), false);
  }
});

test('exits 2 naming the cause for a list changed without a revision', (t) => {
  const run = makeAfkRun(t);

  writeFinish(run, ONE_ITEM);
  appendFileSync(join(run.state.runDirectory, 'finish.json'), ' ');

  assert.deepEqual(runFinish([run.dataDir, run.sessionId]), {
    status: 2,
    stdout: '',
    stderr: `${ PREFIX }finish.json changed after its last revision row 1; record the change with `
      + 'record revise --reason <why>\n',
  });
});

test('exits 2 naming the cause for a list that leaves out a criterion of the plan', (t) => {
  const run = makeAfkRun(t, { state: { plan: PLAN, planSource: 'prompt-log' } });
  const directory = join(run.projectRoot, '.yapus', 'plans', PLAN);

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'plan.md'), '## Acceptance\n\n- A1. One.\n');
  writeFinish(run, ONE_ITEM);

  assert.deepEqual(runFinish([run.dataDir, run.sessionId]), {
    status: 2,
    stdout: '',
    stderr: `${ PREFIX }finish.json leaves out criterion A1 of the plan ${ PLAN }; add an item `
      + 'for it, or remove it with record revise --reason <why> naming A1\n',
  });
});

test('checks the list of a run that has ended', (t) => {
  const run = makeAfkRun(t);

  writeRunState(run.dataDir, run.sessionId, {
    ...run.state,
    endedAt: new Date().toISOString(),
    endReason: 'finished',
  });
  writeFinish(run, {
    items: [{ id: 'F1', text: 'passes', check: { kind: 'command', command: 'true' } }],
    fences: [],
  });

  assert.equal(runFinish([run.dataDir, run.sessionId]).status, 0);
});

test('runs no command of two programs started at once at the same time', {
  timeout: SUBPROCESS_TIMEOUT_MS,
}, async (t) => {
  const run = makeAfkRun(t);

  // A second copy of the script running at once finds the directory taken
  // and fails.
  writeFileSync(join(run.projectRoot, 'probe.sh'), 'mkdir busy || exit 1\nsleep 2\nrmdir busy\n');
  writeFinish(run, {
    items: [{ id: 'F1', text: 'alone', check: { kind: 'command', command: 'bash probe.sh' } }],
    fences: [],
  });

  const codes = await Promise.all([startFinish(run), startFinish(run)]);

  assert.deepEqual(codes, [0, 0]);
});

test('kills the running command and ends by the signal on SIGTERM', async (t) => {
  assert.deepEqual(await cutFinish(t, 'SIGTERM'), { signal: 'SIGTERM', isCommandGone: true });
});

test('kills the running command and ends by the signal on SIGINT', async (t) => {
  assert.deepEqual(await cutFinish(t, 'SIGINT'), { signal: 'SIGINT', isCommandGone: true });
});

test('kills the running command and ends by the signal on SIGHUP', async (t) => {
  assert.deepEqual(await cutFinish(t, 'SIGHUP'), { signal: 'SIGHUP', isCommandGone: true });
});

test('runs no item that writes, deletes or links into the plugin or state dir', (t) => {
  const plugins = join(makeTempDir(t), 'plugins');
  const pluginDataDir = join(plugins, 'data', 'autonomia-inline');
  const states = join(makeTempDir(t), 'state');
  const dataDir = join(states, 'inline');
  const run = makeAfkRun(t, { state: { pluginDataDir } });
  const marker = join(pluginDataDir, 'afk-active');
  const mode = join(dataDir, 'global', 'orchestra', 'mode');
  const commands = [
    `echo x > ${ marker }`,
    `rm ${ marker }`,
    `rm -rf ${ plugins }`,
    `echo x > ${ join('data-link', 'afk-active') }`,
    `echo x > ${ mode }`,
    `rm ${ mode }`,
    `rm -rf ${ states }`,
    `echo x > ${ join('state-link', 'mode') }`,
  ];

  mkdirSync(pluginDataDir, { recursive: true });
  writeFileSync(marker, '');
  writeRunState(dataDir, run.sessionId, run.state);
  mkdirSync(dirname(mode), { recursive: true });
  writeFileSync(mode, 'off\n');
  symlinkSync(pluginDataDir, join(run.projectRoot, 'data-link'));
  symlinkSync(dataDir, join(run.projectRoot, 'state-link'));
  writeFinish(run, {
    items: commands.map((command, index) => ({
      id: `F${ String(index + 1) }`,
      text: 'writes',
      check: { kind: 'command', command, limitSeconds: 10 },
    })),
    fences: [],
  });

  const finish = runFinish([dataDir, run.sessionId]);

  assert.deepEqual(
    {
      status: finish.status,
      outcomes: finish.stdout.split('\n').map((line) => line.replace(RUN_FILE, '$1 run file')),
      stderr: finish.stderr,
      marker: readFileSync(marker, 'utf8'),
      mode: readFileSync(mode, 'utf8'),
    },
    {
      status: 2,
      outcomes: [
        'F1 run file', 'F2 run file', 'F3 run file', 'F4 run file',
        'F5 run file', 'F6 run file', 'F7 run file', 'F8 run file',
        '0 of 8 items pass or are held', '',
      ],
      stderr: '',
      marker: '',
      mode: 'off\n',
    },
  );
});

test('runs no item of a run state without its plugin data directory', (t) => {
  const run = makeAfkRun(t);
  const path = join(run.dataDir, 'sessions', run.sessionId, 'autonomia', 'afk.json');
  const rest = Object.entries(run.state).filter(([name]) => name !== 'pluginDataDir');
  const probe = join(run.pluginDataDir, 'probe');

  writeFinish(run, {
    items: [{ id: 'F1', text: 'x', check: { kind: 'command', command: `echo x > ${ probe }` } }],
    fences: [],
  });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(Object.fromEntries(rest)));

  assert.deepEqual(runFinish([run.dataDir, run.sessionId]), {
    status: 2,
    stdout: '',
    stderr: `${ PREFIX }${ path } is not an afk run state\n`,
  });
  assert.equal(existsSync(probe), false);
});

test('exits 2 when the session has no run, or for other arguments', (t) => {
  const dataDir = makeTempDir(t);

  assert.deepEqual(runFinish([dataDir, 'no-run']), {
    status: 2,
    stdout: '',
    stderr: `${ PREFIX }this session has no afk run\n`,
  });
  assert.deepEqual(runFinish([dataDir, 'no-run', 'extra']), {
    status: 2,
    stdout: '',
    stderr: `${ PREFIX }usage: autonomia afk finish <dataDir> <sessionId>\n`,
  });
});

// Starts the finish program on a command that writes its pid and sleeps,
// sends the program the signal once the command runs, and gives the signal
// that ended the program and whether the command is gone after it.
async function cutFinish(t: TestContext, signal: NodeJS.Signals): Promise<{
  readonly signal: NodeJS.Signals | null;
  readonly isCommandGone: boolean;
}> {
  const run = makeAfkRun(t);
  const pidFile = join(run.projectRoot, 'command.pid');

  writeFinish(run, {
    items: [{
      id: 'F1',
      text: 'sleeps',
      check: { kind: 'command', command: 'echo $$ > command.pid; exec sleep 30' },
    }],
    fences: [],
  });

  const program = spawn(process.execPath, [ENTRY, run.dataDir, run.sessionId], {
    stdio: 'ignore',
  });
  const ended = new Promise<NodeJS.Signals | null>((resolve) => {
    program.on('exit', () => {
      resolve(program.signalCode);
    });
  });
  const pid = await readPidFile(pidFile);

  assert.ok(pid > 0, 'the command wrote no pid');
  program.kill(signal);

  return { signal: await ended, isCommandGone: await isGone(pid) };
}

// Starts the finish program on the run and gives its exit code.
async function startFinish(run: AfkRun): Promise<number | null> {
  const program = spawn(process.execPath, [ENTRY, run.dataDir, run.sessionId], {
    stdio: 'ignore',
  });

  return new Promise((resolve) => {
    program.on('exit', (code) => {
      resolve(code);
    });
  });
}

async function readPidFile(path: string): Promise<number> {
  const deadline = Date.now() + WAIT_MS;

  while (Date.now() < deadline && readIfWritten(path) === '') {
    await delay(POLL_MS);
  }

  return Number(readIfWritten(path));
}

function readIfWritten(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8').trim() : '';
}

// Whether the process is gone within WAIT_MS; one that waits to be reaped
// counts as gone.
async function isGone(pid: number): Promise<boolean> {
  const deadline = Date.now() + WAIT_MS;

  while (Date.now() < deadline && isAlive(pid)) {
    await delay(POLL_MS);
  }

  return !isAlive(pid);
}

function isAlive(pid: number): boolean {
  const ps = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });

  return ps.status === 0 && !ps.stdout.trim().startsWith('Z');
}

function runFinish(args: readonly string[]): {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
} {
  const { status, stdout, stderr } = spawnSync(
    'bash',
    [RUN_SH, 'claude/autonomia/afk/finish', ...args],
    { encoding: 'utf8', timeout: SUBPROCESS_TIMEOUT_MS },
  );

  return { status, stdout, stderr };
}
