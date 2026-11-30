import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  writeRunState,
} from '../../../../../../hooks/claude/delegator/afk/state/write-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeAfkRun } from '../helpers/make-afk-run.ts';
import { writeFinish } from './write-finish.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 30000;
const PREFIX = 'yapus delegator afk finish: ';
const PLAN = '2026-11/some-topic';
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
    stderr: `${ PREFIX }usage: delegator afk finish <dataDir> <sessionId>\n`,
  });
});

function runFinish(args: readonly string[]): {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
} {
  const { status, stdout, stderr } = spawnSync(
    'bash',
    [RUN_SH, 'claude/delegator/afk/finish', ...args],
    { encoding: 'utf8', timeout: SUBPROCESS_TIMEOUT_MS },
  );

  return { status, stdout, stderr };
}
