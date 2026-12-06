import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', 'hooks');
const MAIN = join(HOOKS, 'claude', 'gates', 'research', 'main.ts');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const WRITER = { agent_id: 'a1', agent_type: 'delegator:research-writer' };
const BUILDER = { agent_id: 'a2', agent_type: 'delegator:builder' };
const MAIN_AGENT = {};
const SILENT_PASS = [0, '', ''];
const PLAN = join('.yapus', 'plans', '2026-12', 't');
const RESEARCH_FILE = 'research_0123abcd.md';
const WORKTREE = join('.claude', 'worktrees', 'w');
const OUTSIDE_FORM = makeDenial(
  'yapus delegator research: the research-writer writes only `.yapus/plans/<YYYY-MM>/<topic>/research_<digest>.md` under the project\'s root: this write is refused; return that the file was not written',
);
const ALREADY_STANDS = makeDenial(
  'yapus delegator research: a file already stands at this path, and the research-writer writes only a new research file: this write is refused; return that the file was not written',
);

test('allows the writer a new research file in a plan\'s directory', (t) => {
  const root = makeTempDir(t);
  const gateRun = runGate(root, makeWrite(join(root, PLAN, RESEARCH_FILE), WRITER));

  assert.deepEqual([gateRun.status, gateRun.stdout, gateRun.stderr], SILENT_PASS);
});

test('refuses the writer a Write to the project\'s settings', (t) => {
  const root = makeTempDir(t);
  const gateRun = runGate(root, makeWrite(join(root, '.claude', 'settings.json'), WRITER));

  assert.deepEqual([gateRun.status, gateRun.stderr], [0, '']);
  assert.deepEqual(JSON.parse(gateRun.stdout), OUTSIDE_FORM);
});

test('refuses the writer a Write to a plan', (t) => {
  const root = makeTempDir(t);

  assert.deepEqual(judge(root, join(root, PLAN, 'plan.md')), OUTSIDE_FORM);
});

test('refuses the writer a research file below a plan\'s directory', (t) => {
  const root = makeTempDir(t);

  assert.deepEqual(judge(root, join(root, PLAN, 'sub', RESEARCH_FILE)), OUTSIDE_FORM);
});

test('refuses the writer a research file whose digest holds capital letters', (t) => {
  const root = makeTempDir(t);

  assert.deepEqual(judge(root, join(root, PLAN, 'research_0123ABCD.md')), OUTSIDE_FORM);
});

test('refuses the writer a path whose .. segments leave the plans directory', (t) => {
  const root = makeTempDir(t);
  const filePath = `${ root }/.yapus/plans/2026-12/t/../../../../.claude/${ RESEARCH_FILE }`;

  assert.deepEqual(judge(root, filePath), OUTSIDE_FORM);
});

// Through a directory that is not on disk, the path would read as free while
// the file it names stands.
test('refuses the writer a path whose .. segment names an existing research file', (t) => {
  const root = makeTempDir(t);

  mkdirSync(join(root, PLAN), { recursive: true });
  writeFileSync(join(root, PLAN, RESEARCH_FILE), 'text\n');

  const filePath = `${ root }/.yapus/plans/2026-12/t/sub/../${ RESEARCH_FILE }`;

  assert.deepEqual(judge(root, filePath), OUTSIDE_FORM);
});

test('refuses the writer a relative path', (t) => {
  const root = makeTempDir(t);

  assert.deepEqual(judge(root, join(PLAN, RESEARCH_FILE)), OUTSIDE_FORM);
});

test('refuses the writer a research file of another root', (t) => {
  const root = makeTempDir(t);
  const otherRoot = makeTempDir(t);

  assert.deepEqual(judge(root, join(otherRoot, PLAN, RESEARCH_FILE)), OUTSIDE_FORM);
});

test('refuses the writer every path when the project\'s root is not set', (t) => {
  const root = makeTempDir(t);
  const gateRun = spawnSync(process.execPath, [MAIN], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: undefined },
    input: makeWrite(join(root, PLAN, RESEARCH_FILE), WRITER),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([gateRun.status, gateRun.stderr], [0, '']);
  assert.deepEqual(JSON.parse(gateRun.stdout), OUTSIDE_FORM);
});

test('refuses the writer a research file that already stands', (t) => {
  const root = makeTempDir(t);

  mkdirSync(join(root, PLAN), { recursive: true });
  writeFileSync(join(root, PLAN, RESEARCH_FILE), 'text\n');

  assert.deepEqual(judge(root, join(root, PLAN, RESEARCH_FILE)), ALREADY_STANDS);
});

test('refuses the writer a research file where a link to no file stands', (t) => {
  const root = makeTempDir(t);

  mkdirSync(join(root, PLAN), { recursive: true });
  symlinkSync(join(root, 'absent.md'), join(root, PLAN, RESEARCH_FILE));

  assert.deepEqual(judge(root, join(root, PLAN, RESEARCH_FILE)), ALREADY_STANDS);
});

test('allows the writer a new research file in a topic directory that exists', (t) => {
  const root = makeTempDir(t);

  mkdirSync(join(root, PLAN), { recursive: true });

  const gateRun = runGate(root, makeWrite(join(root, PLAN, RESEARCH_FILE), WRITER));

  assert.deepEqual([gateRun.status, gateRun.stdout, gateRun.stderr], SILENT_PASS);
});

test('allows the writer a new research file in a month whose topic is not made yet', (t) => {
  const root = makeTempDir(t);

  mkdirSync(join(root, '.yapus', 'plans', '2026-12'), { recursive: true });

  const gateRun = runGate(root, makeWrite(join(root, PLAN, RESEARCH_FILE), WRITER));

  assert.deepEqual([gateRun.status, gateRun.stdout, gateRun.stderr], SILENT_PASS);
});

test('allows the writer a new research file under a project root reached through a link', (t) => {
  const realRoot = makeTempDir(t);
  const root = join(makeTempDir(t), 'root');

  symlinkSync(realRoot, root);
  mkdirSync(join(realRoot, PLAN), { recursive: true });

  const gateRun = runGate(root, makeWrite(join(root, PLAN, RESEARCH_FILE), WRITER));

  assert.deepEqual([gateRun.status, gateRun.stdout, gateRun.stderr], SILENT_PASS);
});

test('refuses the writer a research file in a topic directory that links elsewhere', (t) => {
  const root = makeTempDir(t);

  mkdirSync(join(root, '.yapus', 'plans', '2026-12'), { recursive: true });
  symlinkSync(makeTempDir(t), join(root, PLAN));

  assert.deepEqual(judge(root, join(root, PLAN, RESEARCH_FILE)), OUTSIDE_FORM);
});

test('refuses the writer a research file in a topic directory that links to nothing', (t) => {
  const root = makeTempDir(t);

  mkdirSync(join(root, '.yapus', 'plans', '2026-12'), { recursive: true });
  symlinkSync(join(root, 'absent'), join(root, PLAN));

  assert.deepEqual(judge(root, join(root, PLAN, RESEARCH_FILE)), OUTSIDE_FORM);
});

test('refuses the writer a research file below a month directory that is a looping link', (t) => {
  const root = makeTempDir(t);
  const month = join(root, '.yapus', 'plans', '2026-12');

  mkdirSync(join(root, '.yapus', 'plans'), { recursive: true });
  symlinkSync(month, month);

  assert.deepEqual(judge(root, join(root, PLAN, RESEARCH_FILE)), OUTSIDE_FORM);
});

test('refuses the writer a research file where a file stands in place of the topic', (t) => {
  const root = makeTempDir(t);

  mkdirSync(join(root, '.yapus', 'plans', '2026-12'), { recursive: true });
  writeFileSync(join(root, PLAN), 'text\n');

  assert.deepEqual(judge(root, join(root, PLAN, RESEARCH_FILE)), OUTSIDE_FORM);
});

test('refuses the writer a research file below a .yapus that links elsewhere', (t) => {
  const root = makeTempDir(t);
  const elsewhere = makeTempDir(t);

  mkdirSync(join(elsewhere, 'plans', '2026-12', 't'), { recursive: true });
  symlinkSync(elsewhere, join(root, '.yapus'));

  assert.deepEqual(judge(root, join(root, PLAN, RESEARCH_FILE)), OUTSIDE_FORM);
});

test('refuses the writer a research file below a plans directory that links elsewhere', (t) => {
  const root = makeTempDir(t);

  mkdirSync(join(root, '.yapus'));
  symlinkSync(makeTempDir(t), join(root, '.yapus', 'plans'));

  assert.deepEqual(judge(root, join(root, PLAN, RESEARCH_FILE)), OUTSIDE_FORM);
});

test('allows the writer a new research file under a worktree it works in', (t) => {
  const root = makeTempDir(t);
  const worktree = join(root, WORKTREE);

  mkdirSync(worktree, { recursive: true });

  const caller = { ...WRITER, cwd: worktree };
  const gateRun = runGate(root, makeWrite(join(worktree, PLAN, RESEARCH_FILE), caller));

  assert.deepEqual([gateRun.status, gateRun.stdout, gateRun.stderr], SILENT_PASS);
});

test('refuses the writer a research file under neither the root nor the worktree', (t) => {
  const root = makeTempDir(t);
  const worktree = join(root, WORKTREE);

  mkdirSync(worktree, { recursive: true });

  assert.deepEqual(
    judgeFrom(root, worktree, join(makeTempDir(t), PLAN, RESEARCH_FILE)),
    OUTSIDE_FORM,
  );
});

test('refuses the writer a research file under a working directory that is not absolute', (t) => {
  const root = makeTempDir(t);

  mkdirSync(join(root, WORKTREE), { recursive: true });

  assert.deepEqual(
    judgeFrom(root, WORKTREE, join(root, WORKTREE, PLAN, RESEARCH_FILE)),
    OUTSIDE_FORM,
  );
});

test('refuses the writer a research file that already stands under the worktree', (t) => {
  const root = makeTempDir(t);
  const worktree = join(root, WORKTREE);

  mkdirSync(join(worktree, PLAN), { recursive: true });
  writeFileSync(join(worktree, PLAN, RESEARCH_FILE), 'text\n');

  assert.deepEqual(
    judgeFrom(root, worktree, join(worktree, PLAN, RESEARCH_FILE)),
    ALREADY_STANDS,
  );
});

test('refuses the writer a research file below a worktree month that links elsewhere', (t) => {
  const root = makeTempDir(t);
  const worktree = join(root, WORKTREE);

  mkdirSync(join(worktree, '.yapus', 'plans'), { recursive: true });
  symlinkSync(makeTempDir(t), join(worktree, '.yapus', 'plans', '2026-12'));

  assert.deepEqual(
    judgeFrom(root, worktree, join(worktree, PLAN, RESEARCH_FILE)),
    OUTSIDE_FORM,
  );
});

test('refuses the writer a research file below a month directory that links elsewhere', (t) => {
  const root = makeTempDir(t);

  mkdirSync(join(root, '.yapus', 'plans'), { recursive: true });
  symlinkSync(makeTempDir(t), join(root, '.yapus', 'plans', '2026-12'));

  assert.deepEqual(judge(root, join(root, PLAN, RESEARCH_FILE)), OUTSIDE_FORM);
});

test('passes a Write of another agent type to the project\'s settings', (t) => {
  const root = makeTempDir(t);
  const gateRun = runGate(root, makeWrite(join(root, '.claude', 'settings.json'), BUILDER));

  assert.deepEqual([gateRun.status, gateRun.stdout, gateRun.stderr], SILENT_PASS);
});

test('passes a Write with no agent type to the project\'s settings', (t) => {
  const root = makeTempDir(t);
  const gateRun = runGate(root, makeWrite(join(root, '.claude', 'settings.json'), MAIN_AGENT));

  assert.deepEqual([gateRun.status, gateRun.stdout, gateRun.stderr], SILENT_PASS);
});

test('exits 2 with one stderr line and no stdout for stdin that is not JSON', (t) => {
  const gateRun = runGate(makeTempDir(t), '{');

  assert.deepEqual([gateRun.status, gateRun.stdout, gateRun.stderr], [
    2,
    '',
    'yapus delegator research: cannot read the tool call (stdin is not JSON); the write is not judged\n',
  ]);
});

test('writes no file when it allows, refuses or fails', (t) => {
  const root = makeTempDir(t);
  const runs = [
    runGate(root, makeWrite(join(root, PLAN, RESEARCH_FILE), WRITER)),
    runGate(root, makeWrite(join(root, '.claude', 'settings.json'), WRITER)),
    runGate(root, '{'),
  ];

  assert.deepEqual(runs.map((gateRun) => gateRun.status), [0, 0, 2]);
  assert.deepEqual(readdirSync(root), []);
  assert.equal(existsSync(join(root, PLAN)), false);
});

test('refuses the writer a Write to the project\'s settings through the bash entry point', (t) => {
  const root = makeTempDir(t);
  const entryRun = spawnSync('bash', [RUN_SH, 'claude/gates/research'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    input: makeWrite(join(root, '.claude', 'settings.json'), WRITER),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual([entryRun.status, entryRun.stderr], [0, '']);
  assert.deepEqual(JSON.parse(entryRun.stdout), OUTSIDE_FORM);
});

// The JSON that denies a PreToolUse call with the reason given.
function makeDenial(reason: string): unknown {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  };
}

// The parsed denial the gate prints for the writer's Write to filePath in a
// session opened in root.
function judge(root: string, filePath: string): unknown {
  const gateRun = runGate(root, makeWrite(filePath, WRITER));

  assert.deepEqual([gateRun.status, gateRun.stderr], [0, '']);

  return JSON.parse(gateRun.stdout);
}

// The parsed denial the gate prints for the writer's Write to filePath from
// the working directory cwd in a session opened in root.
function judgeFrom(root: string, cwd: string, filePath: string): unknown {
  const gateRun = runGate(root, makeWrite(filePath, { ...WRITER, cwd }));

  assert.deepEqual([gateRun.status, gateRun.stderr], [0, '']);

  return JSON.parse(gateRun.stdout);
}

function runGate(root: string, stdinText: string) {
  return spawnSync(process.execPath, [MAIN], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    input: stdinText,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// A PreToolUse payload of a Write call by the caller whose keys are given,
// none for the main agent.
function makeWrite(filePath: string, caller: Readonly<Record<string, string>>): string {
  return JSON.stringify({
    session_id: 's1',
    hook_event_name: 'PreToolUse',
    tool_name: 'Write',
    tool_input: { file_path: filePath, content: 'text\n' },
    ...caller,
  });
}
