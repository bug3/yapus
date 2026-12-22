import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync, mkdirSync, realpathSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempRepo, type TempFile } from '../../../../../helpers/make-temp-repo.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

const MAIN = join(
  import.meta.dirname, '..', '..', '..', '..', '..', '..',
  'hooks', 'claude', 'orchestra', 'gates', 'launch', 'main.ts',
);
const SUBPROCESS_TIMEOUT_MS = 10000;
const PLAN = '.yapus/plans/2026-12/work/plan.md';
const FINISHER = { subagent_type: 'orchestra:finisher' };
const HEADING = '## Standards\n\nThe rules that cover the files this task names.';

// The rules of the project: one a language, one for tests alone, one for
// every file and one that Claude Code always loads.
const RULES: readonly TempFile[] = [
  makeRule('always.md', undefined),
  makeRule('names.md', '  - "**"\n'),
  makeRule('python.md', "  - '**/*.py'\n"),
  makeRule('tests.md', '  - "tests/**"\n'),
  makeRule('typescript.md', '  - "**/*.{ts,tsx}"\n  - package.json\n'),
];

interface Setup {
  // Below the project's root and below the configuration directory, instead of
  // RULES in the project and nothing in the other.
  readonly project?: readonly TempFile[];
  readonly config?: readonly TempFile[];
}

interface Machine {
  readonly env: NodeJS.ProcessEnv;
  readonly projectDir: string;
  readonly configDir: string;
  readonly stateDirectory: string;
}

test('gives a builder the rules of its file at the end of its prompt, the rest unchanged', (t) => {
  const machine = makeMachine(t, { project: [makeRule('python.md', '  - "**/*.py"\n')] });
  const toolInput = {
    subagent_type: 'orchestra:builder', description: '[deep] Do x', model: 'opus',
    prompt: 'Files you may change: src/a.py', run_in_background: true,
  };
  const hookRun = runHook(machine, toolInput);

  assert.deepEqual([hookRun.status, hookRun.stderr], [0, '']);
  assert.deepEqual(JSON.parse(hookRun.stdout), {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      updatedInput: {
        ...toolInput,
        prompt: `${ toolInput.prompt }\n\n${ HEADING }\n\n### python.md\n\n# python.md\n\nBody.`,
      },
    },
  });
});

test('gives the rules of TypeScript alone to a TypeScript task that cites a Python file', (t) => {
  const prompt = 'Goal: port the reader of `old/read.py:12-40` as it is.\n'
    + 'Files you may change: `src/read.ts` and tests/read.test.ts:3.\nOracle: npm test\n';

  assert.deepEqual(getGiven(t, prompt), ['names.md', 'tests.md', 'typescript.md']);
});

test('gives the rules of Python alone to a Python task that cites a TypeScript file', (t) => {
  const prompt = 'Goal: port the reader of `src/read.ts` as it is.\n\n'
    + '## Files to create\n\n- `old/read.py`, new\n\nFollow the names of src/names.ts.\n';

  assert.deepEqual(getGiven(t, prompt), ['names.md', 'python.md']);
});

test('gives the rules of both languages to a task that changes both', (t) => {
  const prompt = 'You may change:\n- src/a.ts\n- old/a.py\n';

  assert.deepEqual(getGiven(t, prompt), ['names.md', 'python.md', 'typescript.md']);
});

test('reads every path of a prompt that does not say what may be changed', (t) => {
  assert.deepEqual(
    getGiven(t, 'Repair the crash in src/a.ts, seen from (old/a.py).'),
    ['names.md', 'python.md', 'typescript.md'],
  );
});

test('reads a file beside those that may be changed also when the prompt forbids it', (t) => {
  assert.deepEqual(
    getGiven(t, 'Change only src/a.ts. Do not touch old/a.py.\n\nThe form is that of old/a.sh.'),
    ['names.md', 'python.md', 'typescript.md'],
  );
});

test('reads a sentence that allows files whole, also when it forbids something about one', (t) => {
  assert.deepEqual(
    [
      getGiven(t, 'Files you may change: src/a.ts (no change to its exports), old/a.py'),
      getGiven(t, 'You may change:\n- src/a.ts (do not change its name), old/a.py'),
      getGiven(t, 'Change only what it does not export yet, src/write-a.ts, and old/a.py.'),
    ],
    [
      ['names.md', 'python.md', 'typescript.md'],
      ['names.md', 'python.md', 'typescript.md'],
      ['names.md', 'python.md', 'typescript.md'],
    ],
  );
});

test('reads every line of a paragraph that says what may be changed', (t) => {
  assert.deepEqual(
    getGiven(t, 'You may change src/a.ts.\nTests go in old/a_test.py.'),
    ['names.md', 'python.md', 'typescript.md'],
  );
});

test('reads the list under a line that says what may be changed, whatever stands between', (t) => {
  const items = '1. `old/a.py`, the reader\n\n   its lines alone\n\n2. `tests/a.sh`\n';
  const cited = 'The form is that of src/a.ts.\n\n';

  assert.deepEqual(
    [
      getGiven(t, `${ cited }## Files you may change\n\nOthers work in src/. Use:\n\n${ items }`),
      getGiven(t, `${ cited }## Files you may change\n\n### Code\n\n${ items }\n## Goal\n\nx`),
      getGiven(t, `${ cited }Files you may change\n${ items }`),
      getGiven(t, `${ cited }Touch ONLY:\n\n${ items }\nRead src/b.ts too.`),
      getGiven(t, `${ cited }Files you may change:\n\nOthers work in src/.\n\n${ items }`),
      getGiven(t, `${ cited }You may change only these files.\n\n${ items }`),
    ],
    [
      ['names.md', 'python.md', 'tests.md'],
      ['names.md', 'python.md', 'tests.md'],
      ['names.md', 'python.md', 'tests.md'],
      ['names.md', 'python.md', 'tests.md'],
      ['names.md', 'python.md', 'tests.md'],
      ['names.md', 'python.md', 'tests.md'],
    ],
  );
});

test('leaves out a list or a field that stands after the files that may be changed', (t) => {
  assert.deepEqual(
    [
      getGiven(t, '## Files you may change\n\n- src/a.ts\n\nRead first:\n\n- old/read.py'),
      getGiven(t, 'Files you may change:\n- src/a.ts\n\nDo not touch:\n\n- old/a.py'),
      getGiven(t, '## Goal\nYou may change src/a.ts.\n\nThe form is that of old/read.py.'),
      getGiven(t, '## Files you may change\n\nsrc/a.ts\n\nContext: ported from old/read.py.'),
      getGiven(t, 'Goal: port old/read.py.\nFiles you may change, no others (all in x.y): a.ts'),
    ],
    [
      ['names.md', 'typescript.md'],
      ['names.md', 'typescript.md'],
      ['names.md', 'typescript.md'],
      ['names.md', 'typescript.md'],
      ['names.md', 'typescript.md'],
    ],
  );
});

test('reads a dotted name of the code as no file', (t) => {
  assert.deepEqual(
    getGiven(t, 'You may change the reader that calls `JSON.parse`.\n\nIt is in src/a.ts.'),
    ['names.md', 'typescript.md'],
  );
});

test('expands braces and matches a glob as it is written', (t) => {
  assert.deepEqual(
    [
      getGiven(t, 'Write only `old/{a,b}.{py,txt}`.'),
      getGiven(t, 'Write only `src/**/*.py`.'),
      getGiven(t, 'Write only new files under tests/.'),
    ],
    [['names.md', 'python.md'], ['names.md', 'python.md'], ['names.md', 'tests.md']],
  );
});

test('reads a path of a worktree outside the project from the root of the worktree', (t) => {
  const worktree = makeTempRepo(t);

  assert.deepEqual(
    getGiven(t, `Files you may change: ${ worktree }/tests/a.py`),
    ['names.md', 'python.md', 'tests.md'],
  );
});

test('gives a finisher the rules of the files its slice\'s row names alone', (t) => {
  const plan = makePlan([
    '| S2 | `src/a.ts` | none |',
    '| S03 | `old/{a,b}/**/*.py`, runs `tests/a.sh` | none |',
  ]);
  const machine = makeMachine(t, { project: [...RULES, plan] });
  const prompt = `Finish slice S3 of the plan ${ PLAN }: it follows S2 and src/a.ts.`;
  const named = makeInput(prompt, FINISHER);
  const tagged = makeInput(prompt, { ...FINISHER, description: '[deep] SP2 S2 Do x' });

  assert.deepEqual(
    [getNames(runHook(machine, named)), getNames(runHook(machine, tagged))],
    [['names.md', 'python.md', 'tests.md'], ['names.md', 'typescript.md']],
  );
});

test('gives a finisher the rules of its prompt\'s files when its row cannot be read', (t) => {
  const plan = makePlan(['| S7 | `old/a.py` | none |']);
  const withPlan = makeMachine(t, { project: [...RULES, plan] });
  const withoutPlan = makeMachine(t, {});
  const prompt = `Plan: ${ PLAN }. Files to change: src/a.ts`;
  const unlisted = makeInput(prompt, { ...FINISHER, description: '[deep] S7b Do x' });
  const listed = makeInput(prompt, { ...FINISHER, description: '[deep] S7 Do x' });

  assert.deepEqual(
    [getNames(runHook(withPlan, unlisted)), getNames(runHook(withoutPlan, listed))],
    [['names.md', 'typescript.md'], ['names.md', 'typescript.md']],
  );
});

test('gives a body that stands in two rule folders once', (t) => {
  const machine = makeMachine(t, {
    config: [{ ...makeRule('typescript.md', '  - "**/*.ts"\n'), path: 'rules/x/typescript.md' }],
  });

  assert.deepEqual(getNames(runHook(machine, makeInput('Change only src/a.ts'))), [
    'typescript.md', 'names.md',
  ]);
});

test('follows a rule that is a link to a file', (t) => {
  const machine = makeMachine(t, {
    project: [{ ...makeRule('CODE.md', '  - "**/*.ts"\n'), path: 'standards/CODE.md' }],
  });

  mkdirSync(join(machine.projectDir, '.claude', 'rules'), { recursive: true });
  symlinkSync('../../standards/CODE.md', join(machine.projectDir, '.claude/rules/code.md'));
  symlinkSync('../../standards/GONE.md', join(machine.projectDir, '.claude/rules/gone.md'));

  assert.deepEqual(getNames(runHook(machine, makeInput('Change only src/a.ts'))), ['code.md']);
});

test('leaves out the rules that claudeMdExcludes of any of the settings names', (t) => {
  const makeExcludes = (path: string, pattern: string): TempFile => (
    { path, text: JSON.stringify({ claudeMdExcludes: [pattern] }) }
  );
  const machine = makeMachine(t, {
    project: [
      ...RULES,
      makeExcludes('.claude/settings.json', '**/rules/yapus/ordo/**'),
      makeExcludes('.claude/settings.local.json', '**/names.md'),
    ],
    config: [
      { ...makeRule('code.md', '  - "**"\n'), path: 'rules/yapus/ordo/code.md' },
      { ...makeRule('own.md', '  - "**"\n'), path: 'rules/own.md' },
      makeExcludes('settings.json', '**/typescript.md'),
    ],
  });

  assert.deepEqual(
    getNames(runHook(machine, makeInput('Change only src/a.ts, old/a.py'))),
    ['own.md', 'python.md'],
  );
});

test('gives nothing to another agent or for a task whose files no rule can cover', (t) => {
  const machine = makeMachine(t, {});
  const outputs = [
    makeInput('Change only src/a.ts', { subagent_type: 'orchestra:reader' }),
    makeInput('Answer yes and/or no, e.g. as v1.2 of `JSON.parse` does; see https://example.com/.'),
    makeInput('Change only .yapus/plans/2026-12/work/notes.md.\n\nRead src/a.ts.'),
    makeInput(undefined),
  ].map((toolInput) => runHook(machine, toolInput));

  assert.deepEqual(
    outputs.map(({ status, stdout, stderr }) => [status, stdout, stderr]),
    [[0, '', ''], [0, '', ''], [0, '', ''], [0, '', '']],
  );
});

test('gives nothing in a session switched off', (t) => {
  const machine = makeMachine(t, {});
  const modeDirectory = join(machine.stateDirectory, 'global', 'orchestra');

  mkdirSync(modeDirectory, { recursive: true });
  writeFileSync(join(modeDirectory, 'mode'), 'off');

  const hookRun = runHook(machine, makeInput('Change only src/a.ts'));

  assert.deepEqual([hookRun.status, hookRun.stdout, hookRun.stderr], [0, '', '']);
});

test('allows a launch unchanged when a rule or a settings file cannot be read', (t) => {
  const unreadable = makeMachine(t, {});
  const broken = makeMachine(t, {
    project: [...RULES, { path: '.claude/settings.json', text: '{' }],
  });

  chmodSync(join(unreadable.projectDir, '.claude', 'rules', 'names.md'), 0o000);

  const outputs = [unreadable, broken]
    .map((machine) => runHook(machine, makeInput('Change only src/a.ts')));

  assert.deepEqual(
    outputs.map(({ status, stdout, stderr }) => [status, stdout, stderr]),
    [[0, '', ''], [0, '', '']],
  );
});

test('hands the memory rule of the agent type and the standards in one object', (t) => {
  const memoryRule = {
    path: '.yapus/memory/rules/a.md',
    text: '---\ndescription: "About a."\nevent: "launch orchestra:builder"\n---\n\nSay a.\n',
  };
  const broken = { path: '.claude/settings.json', text: '{' };
  const input = makeInput('Change only src/a.ts');
  const whole = runHook(makeMachine(t, { project: [...RULES, memoryRule] }), input);
  const alone = runHook(makeMachine(t, { project: [...RULES, memoryRule, broken] }), input);
  const context = 'Memory rule .yapus/memory/rules/a.md applies to this call:\nSay a.';

  assert.deepEqual(getNames(whole), ['names.md', 'typescript.md']);
  assert.deepEqual(
    [readOutput(whole).additionalContext, readOutput(alone)],
    [context, { hookEventName: 'PreToolUse', additionalContext: context }],
  );
});

test('gives a prompt longer than a pipe holds whole', (t) => {
  const prompt = `Change only src/a.ts\n\n${ 'x'.repeat(300000) }`;

  assert.deepEqual(getGiven(t, prompt), ['names.md', 'typescript.md']);
});

test('reads a long prompt of many braces before its time limit', (t) => {
  const words = 'no '.repeat(60000);
  const prompt = `${ words }change only src/${ '{a,b}'.repeat(40) }.ts, src/a.ts\n\n${ words }`;
  const machine = makeMachine(t, {});
  const hookRun = runHook(machine, makeInput(prompt));

  assert.deepEqual(getNames(hookRun), ['names.md', 'typescript.md']);
});

function makeRule(fileName: string, paths: string | undefined): TempFile {
  const head = paths === undefined ? '' : `---\npaths:\n${ paths }---\n\n`;

  return { path: `.claude/rules/${ fileName }`, text: `${ head }# ${ fileName }\n\nBody.\n` };
}

function makePlan(rows: readonly string[]): TempFile {
  const lines = ['## Slices', '', '| Id | Files | Needs |', '|---|---|---|', ...rows];

  return { path: PLAN, text: `${ lines.join('\n') }\n` };
}

function makeInput(
  prompt: string | undefined,
  fields: Readonly<Record<string, string>> = {},
): Readonly<Record<string, unknown>> {
  return {
    subagent_type: 'orchestra:builder', description: '[deep] Do x', prompt, ...fields,
  };
}

// The names of the rules a builder with the prompt is given, in their order.
function getGiven(t: TestContext, prompt: string): string[] {
  return getNames(runHook(makeMachine(t, {}), makeInput(prompt)));
}

function getNames(hookRun: { readonly stdout: string }): string[] {
  const { updatedInput } = readOutput(hookRun);

  assert.ok(isRecord(updatedInput) && typeof updatedInput.prompt === 'string');

  const [, standards = ''] = updatedInput.prompt.split(HEADING);

  return [...standards.matchAll(/^### (.+)$/gmu)].map((match) => match[1] ?? '');
}

function readOutput({ stdout }: { readonly stdout: string }): Readonly<Record<string, unknown>> {
  const output: unknown = JSON.parse(stdout);

  assert.ok(isRecord(output) && isRecord(output.hookSpecificOutput));

  return output.hookSpecificOutput;
}

function runHook(machine: Machine, toolInput: Readonly<Record<string, unknown>>) {
  return spawnSync(process.execPath, [MAIN], {
    cwd: machine.env.TMPDIR,
    encoding: 'utf8',
    env: machine.env,
    input: JSON.stringify({ session_id: 's1', tool_name: 'Agent', tool_input: toolInput }),
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// A project, a configuration directory and a home of the test's own, so the
// hook reads no rule of the person who runs it.
function makeMachine(t: TestContext, { project = RULES, config = [] }: Setup): Machine {
  const tempDir = realpathSync(makeTempDir(t));
  const projectDir = join(tempDir, 'project');
  const configDir = join(tempDir, 'config');
  const { env, stateDirectory } = makeStateDirs(t, {
    plugin: 'orchestra', origin: 'inline', configDirectory: configDir,
  });

  mkdirSync(projectDir);
  writeFiles(projectDir, project);
  writeFiles(configDir, config);

  return {
    env: { ...env, TMPDIR: tempDir, CLAUDE_PROJECT_DIR: projectDir },
    projectDir,
    configDir,
    stateDirectory,
  };
}

function writeFiles(root: string, files: readonly TempFile[]): void {
  for (const { path, text } of files) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}
