import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { runtimePath } from '../../../hooks/codex/session/read-hook.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { readPointKinds } from '../../../hooks/shared/discussion/read-point-kinds.ts';
import { writeRefusal } from '../../../hooks/shared/files/write-refusal.ts';
import { projectBase } from '../../../hooks/shared/history/machine-root.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { type Lab, makeLab } from '../fixtures/make-lab.ts';

const SESSION = 'session';
const TURN = 'turn';
const OWNERS = ['orchestra', 'memento', 'contextus', 'autonomia'] as const;
const APPROVAL = /Approve this one command to run outside the sandbox/;
// Codex's macOS sandbox gives a command CODEX_SANDBOX=seatbelt and answers a
// write outside its writable roots with EPERM (measured with `codex sandbox`).
// The preload answers the writes the commands make under YAPUS_TEST_REFUSED
// the same way, so the refusal runs on every platform.
const SANDBOX = 'seatbelt';
const PRELOAD = [
  "import fs from 'node:fs';",
  "import { syncBuiltinESMExports } from 'node:module';",
  "const refused = process.env.YAPUS_TEST_REFUSED + '/';",
  'const refuse = (call, syscall) => (path, ...rest) => {',
  '  if (!String(path).startsWith(refused)) return call(path, ...rest);',
  "  throw Object.assign(new Error(`EPERM: operation not permitted, ${syscall} '${path}'`),",
  "    { code: 'EPERM', syscall, path: String(path) });",
  '};',
  "fs.writeFileSync = refuse(fs.writeFileSync, 'open');",
  "fs.renameSync = refuse(fs.renameSync, 'rename');",
  'syncBuiltinESMExports();',
].join('\n');
const HOME = '/home/person';
const WORK = '/home/person/.yapus/projects/p/work';

interface Setup {
  readonly lab: Lab;
  readonly runtime: string;
}

function setup(t: TestContext): Setup {
  const lab = makeLab(t);
  const runtime = runtimePath(lab.env.HOME ?? '', SESSION);

  for (const owner of OWNERS) {
    mkdirSync(join(runtime, owner), { recursive: true });
    writeFileSync(join(runtime, owner, 'active.json'), JSON.stringify({
      format: 1, initial: lab.cwd, epoch: 'epoch', turn: TURN,
    }));
  }

  return { lab, runtime };
}

// The entry, relative to the repository, and its arguments, run under the
// sandbox's answer for the directory `refused`.
function run({ lab }: Setup, [entry = '', ...args]: readonly string[], refused: string) {
  const preload = `data:text/javascript,${ encodeURIComponent(PRELOAD) }`;

  return spawnSync(process.execPath, ['--import', preload, join(SOURCE, entry), ...args], {
    cwd: lab.cwd, encoding: 'utf8', timeout: 10000, env: {
      ...lab.env, CODEX_THREAD_ID: SESSION, CODEX_SANDBOX: SANDBOX, YAPUS_TEST_REFUSED: refused,
    },
  });
}

function refusal(code: string, syscall: string, path: string): Error {
  return Object.assign(new Error(`${ code }: refused, ${ syscall } '${ path }'`),
    { code, syscall, path });
}

function assertRefusal(output: { status: number | null; stderr: string }, path: string): void {
  assert.equal(output.status, 2, output.stderr);
  assert.ok(output.stderr.includes(`does not let the command write ${ path }`), output.stderr);
  assert.match(output.stderr, /session's sandbox/);
  assert.match(output.stderr, APPROVAL);
}

test('names the refused path and the approval when Memento cannot write its store', (t) => {
  const state = setup(t);
  const directory = join(state.runtime, 'memento');

  const output = run(state, ['hooks/codex/memento/commands/main.ts', 'organize'], directory);

  assert.match(output.stderr, /^Memento failed\. /, output.stderr);
  assertRefusal(output, join(directory, 'layout.json.'));
});

test('names the refused path and the approval when Orchestra cannot write its store', (t) => {
  const state = setup(t);
  const directory = join(state.runtime, 'orchestra');

  writeFileSync(join(directory, 'request.json'),
    JSON.stringify({ action: 'switch', turn: TURN, choice: ['off'] }));
  const output = run(state, ['hooks/codex/orchestra/commands/main.ts', 'switch', 'off'],
    directory);

  assert.match(output.stderr, /^Orchestra failed\. /, output.stderr);
  assertRefusal(output, join(directory, 'request.json'));
});

test('names the refused path and the approval when Autonomia cannot write its store', (t) => {
  const state = setup(t);
  const { lab } = state;
  const project = projectIdentity(lab.cwd, lab.env);
  const id = 'run';
  const runDirectory = join(projectBase(lab.env.HOME ?? ''), 'projects', project.id,
    'autonomia', id);
  const directory = join(state.runtime, 'autonomia');

  mkdirSync(runDirectory, { recursive: true });
  writeFileSync(join(runDirectory, 'run.json'), JSON.stringify({
    format: 1, id, root: project.directory, repository: project.id, controller: 1, start: 1,
    deadline: 2, phase: 'ready', baseline: 'base', point: 'point', revision: 0, stamp: 'stamp',
    allowed: [], notes: [], processes: [], results: [],
    handover: { checks: [], backups: [], fences: [], review: false },
  }));
  writeFileSync(join(directory, 'request.json'),
    JSON.stringify({ word: 'off', rest: '', turn: TURN }));
  const output = run(state, ['hooks/codex/autonomia/commands/main.ts', 'afk', 'off'], directory);

  assert.match(output.stderr, /^Yapus AFK\. /, output.stderr);
  assertRefusal(output, join(directory, 'request.json'));
});

test('names the refused path and the approval when Contextus cannot write its store', (t) => {
  const state = setup(t);
  const plan = '2026-12/demo';
  const agreement = join(state.lab.cwd, '.yapus/plans', plan, 'agreement.md');
  const catalog = readPointKinds();
  const directory = join(state.runtime, 'contextus');

  assert.ok(catalog.kind === 'kinds');
  const points = catalog.kinds.map(({ id }, number) =>
    `- P${ String(number + 1) }. ${ id }, not arising: no such step`);

  mkdirSync(dirname(agreement), { recursive: true });
  writeFileSync(agreement, ['## Work', 'Demo', '## Points', ...points, '## Ok'].join('\n'));
  const output = run(state, ['hooks/codex/contextus/commands/main.ts', 'discussion', plan],
    directory);

  assert.match(output.stderr, /^Contextus failed\. /, output.stderr);
  assertRefusal(output, join(directory, 'agreements/'));
});

test('keeps the first line of an error that is no refused write', (t) => {
  const state = setup(t);
  const output = run(state, ['hooks/codex/orchestra/commands/main.ts', 'switch', 'off'],
    join(state.runtime, 'contextus'));

  assert.equal(output.stderr,
    'Orchestra failed. Expected an explicit user request for orchestra:switch and its value\n');
});

test('names the sandbox for a mkdir in the store that the Codex sandbox refuses', () => {
  assert.equal(writeRefusal(refusal('EPERM', 'mkdir', WORK), { HOME, CODEX_SANDBOX: SANDBOX }),
    "This session's sandbox does not let the command write /home/person/.yapus/projects/p/work. "
      + 'Approve this one command to run outside the sandbox, then run it again');
});

test('keeps the first line of a refused write outside the Codex sandbox', () => {
  assert.equal(writeRefusal(refusal('EPERM', 'mkdir', WORK), { HOME }),
    "EPERM: refused, mkdir '/home/person/.yapus/projects/p/work'");
});

test('keeps the first line of a refusal that is not the sandbox answer', () => {
  assert.equal(writeRefusal(refusal('EACCES', 'rename', WORK), { HOME, CODEX_SANDBOX: SANDBOX }),
    "EACCES: refused, rename '/home/person/.yapus/projects/p/work'");
});

test('keeps the first line of a refused write outside the store', () => {
  assert.equal(writeRefusal(refusal('EPERM', 'mkdir', '/home/person/notes'),
    { HOME, CODEX_SANDBOX: SANDBOX }), "EPERM: refused, mkdir '/home/person/notes'");
});
