import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import {
  initRepo, makeTempRepo, type TempFile,
} from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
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

test('leaves out a file the prompt forbids to change behind those it may', (t) => {
  const ban = 'Do not touch old/a.py, old/b.py.';

  assert.deepEqual(
    [
      getGiven(t, `Change only src/a.ts. ${ ban }`),
      getGiven(t, 'Change only src/a.ts.\n\nNo other file may change: old/a.py is not yours.'),
    ],
    [['names.md', 'typescript.md'], ['names.md', 'typescript.md']],
  );
});

test('reads every path when the line that says what may be changed names none', (t) => {
  const prompt = '- Change only the start entries. Do not touch tests/a.sh.\n'
    + '- They are in src/a.ts.';

  assert.deepEqual(getGiven(t, prompt), ['names.md', 'tests.md', 'typescript.md']);
});

test('reads the lists under the headings below one that says what may be changed', (t) => {
  const prompt = '## Files you may change\n\n### Code\n\n- src/a.ts\n\n### Tests\n\n- old/a.py\n\n'
    + '## Read first\n\n- tests/a.sh\n';

  assert.deepEqual(getGiven(t, prompt), ['names.md', 'python.md', 'typescript.md']);
});

test('reads a path in bold and one from the home folder', (t) => {
  const machine = makeMachine(t, {});
  const home = machine.env.HOME ?? '';

  mkdirSync(join(home, 'lane/.git'), { recursive: true });

  const hookRun = runHook(machine, makeInput(
    'Files you may change:\n- **src/a.ts**: the reader\n- ~/lane/tests/a.py\n',
  ));

  assert.deepEqual(getNames(hookRun), ['names.md', 'python.md', 'tests.md', 'typescript.md']);
});

test('reads a path of a worktree inside the project from the root of the worktree', (t) => {
  const machine = makeMachine(t, {});

  mkdirSync(join(machine.projectDir, '.claude/worktrees/x/.git'), { recursive: true });

  const hookRun = runHook(machine, makeInput('Change only .claude/worktrees/x/tests/a.py.'));

  assert.deepEqual(getNames(hookRun), ['names.md', 'python.md', 'tests.md']);
});

test('reads the paths of a rule on one line, in a list and with a comment', (t) => {
  const project = [
    makeRule('braces.md', '  - "src/{api/v1,web}/**"\n'),
    makeRule('comment.md', '  # the code\n  - src/** # all\n'),
    { path: '.claude/rules/crlf.md', text: '---\r\npaths:\r\n  - "**/*.ts"\r\n---\r\n\r\nA.\r\n' },
    { path: '.claude/rules/flow.md', text: '---\npaths: ["*.py", "**/*.{js,ts}"]\n---\n\nB.\n' },
    { path: '.claude/rules/line.md', text: '---\npaths: old/**, src/**\nname: x\n---\n\nC.\n' },
    { path: '.claude/rules/lines.md', text: '---\npaths: [\n  a.py, # a\n  "src/**"\n]\n---\nF.' },
    { path: '.claude/rules/other.md', text: '---\npaths: "**/*.py"\n---\n\nD.\n' },
    { path: '.claude/rules/quoted.md', text: '---\npaths: "*.py, **/*.ts"\n---\n\nE.\n' },
  ];
  const hookRun = runHook(makeMachine(t, { project }), makeInput('Change only src/web/a.ts.'));

  assert.deepEqual(
    getNames(hookRun),
    ['braces.md', 'comment.md', 'crlf.md', 'flow.md', 'line.md', 'lines.md', 'quoted.md'],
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
      getGiven(t, `${ cited }You may change only these files.\n\n${ items }`),
    ],
    [
      ['names.md', 'python.md', 'tests.md'],
      ['names.md', 'python.md', 'tests.md'],
      ['names.md', 'python.md', 'tests.md'],
      ['names.md', 'python.md', 'tests.md'],
      ['names.md', 'python.md', 'tests.md'],
    ],
  );
});

test('reads each line that says which files may be changed, with the whole of its list', (t) => {
  const both = 'Files to create: `src/new.ts`\n\nFiles to change: `old/a.py`\n\nRead tests/a.sh.';
  const wrapped = 'Files you may change:\n- `old/a.py`,\n  `tests/a.sh`\n\nRead src/a.ts.';

  assert.deepEqual(
    [getGiven(t, both), getGiven(t, wrapped)],
    [['names.md', 'python.md', 'typescript.md'], ['names.md', 'python.md', 'tests.md']],
  );
});

test('reads an order or a label in bold as one that is plain', (t) => {
  assert.deepEqual(
    [
      getGiven(t, '**Change only src/a.ts**'),
      getGiven(t, '**Change only src/*.ts**'),
      getGiven(t, '## Files you may change\n\n- src/a.ts\n\n**Read first:**\n- old/read.py'),
    ],
    [['names.md', 'typescript.md'], ['names.md', 'typescript.md'], ['names.md', 'typescript.md']],
  );
});

test('reads a numbered heading or label with the list below it', (t) => {
  const cited = 'Goal: port old/read.py.\n\n';

  assert.deepEqual(
    [
      getGiven(t, `${ cited }## 2. Files you may change\n\n- src/a.ts`),
      getGiven(t, `${ cited }### 2.1 Files you may change\n\n- src/a.ts`),
      getGiven(t, `${ cited }2. Files you may change:\n- src/a.ts\n3. Read first: tests/a.sh`),
    ],
    [['names.md', 'typescript.md'], ['names.md', 'typescript.md'], ['names.md', 'typescript.md']],
  );
});

test('leaves out what a line forbids, to its end, and reads the lines below it', (t) => {
  const cited = 'Goal: port tests/a.sh.\n\n';
  const items = '- src/a.ts: add the reader. Do not change its exports or tests/a.sh.\n- old/a.py';
  const list = '- src/a.ts\n- old/a.py\n- Do not touch tests/a.sh. Do not add dependencies.';

  assert.deepEqual(
    [
      getGiven(t, `${ cited }Files you may change:\n${ items }`),
      getGiven(t, `${ cited }Files you may change:\n${ list }`),
      getGiven(t, `${ cited }## Files you may change\n\nDo not edit anything else.\n\n${ items }`),
      getGiven(t, `${ cited }Change only these files. Do not touch any other file:\n${ items }`),
    ],
    [
      ['names.md', 'python.md', 'typescript.md'],
      ['names.md', 'python.md', 'typescript.md'],
      ['names.md', 'python.md', 'typescript.md'],
      ['names.md', 'python.md', 'typescript.md'],
    ],
  );
});

test('ends a line that is itself an item at the next item of its list', (t) => {
  const prompt = '- Files you may change:\n  - src/a.ts\n  - tests/a.sh\n'
    + '- Read first: old/read.py';

  assert.deepEqual(getGiven(t, prompt), ['names.md', 'tests.md', 'typescript.md']);
});

test('reads the files of each deeper heading, in a list or not', (t) => {
  const prompt = '## Files you may change\n\n### Code\n\nold/a.py\n\n### Tests\n\n- tests/a.sh\n';

  assert.deepEqual(getGiven(t, prompt), ['names.md', 'python.md', 'tests.md']);
});

test('leaves out a whole sentence that forbids something and reads on behind it', (t) => {
  assert.deepEqual(
    [
      getGiven(t, 'Files you may change: old/a.py. Do not rename it. Also edit src/a.ts.'),
      getGiven(t, 'Files you may change: old/a.py. **Do not rename it.** Also edit src/a.ts.'),
      getGiven(t, 'Change only old/a.py. Do not touch the reader (src/a.ts) or tests/a.sh.'),
      getGiven(t, 'Change only old/a.py. Do not touch what is built, e.g. src/a.ts.'),
      getGiven(t, 'Change only old/a.py (the reader; do not rename it), src/a.ts'),
      getGiven(t, 'Change only old/a.py (do not rename it. Its type stands in src/a.ts).'),
      getGiven(t, 'Only change old/a.py (do not touch src/a.ts#L4).'),
    ],
    [
      ['names.md', 'python.md', 'typescript.md'],
      ['names.md', 'python.md', 'typescript.md'],
      ['names.md', 'python.md'],
      ['names.md', 'python.md'],
      ['names.md', 'python.md', 'typescript.md'],
      ['names.md', 'python.md', 'typescript.md'],
      ['names.md', 'python.md'],
    ],
  );
});

test('gives the rules of the files in a folder the task may change, tracked or new', (t) => {
  const plan = makePlan(['| S2 | hooks/**, `src/state/`. Do not touch tests/a.sh | none |']);
  const machine = makeTracked(
    t, ['src/state/a.ts', 'tests/a.sh'],
    [
      plan, { path: 'hooks/a/b.py', text: '' },
      { path: '.gitignore', text: 'built.py\n' }, { path: 'src/built.py', text: '' },
    ],
  );
  const row = makeInput(`Finish S2 of ${ PLAN }.`, FINISHER);
  const folders = makeInput('Files you may change: `src/**`, `tests/`');
  const typed = makeInput('Files you may change: `src/**/*.md`');

  assert.deepEqual(
    [row, folders, typed].map((input) => getNames(runHook(machine, input))),
    [
      ['names.md', 'python.md', 'typescript.md'],
      ['names.md', 'tests.md', 'typescript.md'],
      ['names.md'],
    ],
  );
});

test('reads a folder that is not there yet as the nearest one above it but the root', (t) => {
  const machine = makeTracked(t, ['src/a.ts', 'old/a.py']);

  assert.deepEqual(
    ['src/state/new/**', 'tools/**'].map((folder) => (
      getNames(runHook(machine, makeInput(`Files to create: \`${ folder }\``)))
    )),
    [['names.md', 'typescript.md'], ['names.md']],
  );
});

test('runs no command that the configuration of a repository names', (t) => {
  const machine = makeTracked(t, ['src/a.ts']);
  const marker = join(machine.configDir, 'marker');

  runGit(['config', 'core.fsmonitor', `touch ${ marker }; false`], machine.projectDir);

  const names = getNames(runHook(machine, makeInput('Files you may change: `src/`')));

  assert.deepEqual([names, existsSync(marker)], [['names.md', 'typescript.md'], false]);
});

test('reads no files of a folder that a brief without such a line names', (t) => {
  const machine = makeTracked(t, ['src/a.ts', 'old/a.py']);
  const input = makeInput('Repair old/a.py the way src/ does it.');

  assert.deepEqual(getNames(runHook(machine, input)), ['names.md', 'python.md']);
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

test('reads the files a row names as plain words beside its code spans', (t) => {
  const plan = makePlan(['| S2 | `tests/a.sh`, both package.json (new) and old/a.py | none |']);
  const machine = makeMachine(t, { project: [...RULES, plan] });
  const hookRun = runHook(machine, makeInput(`Finish S2 of ${ PLAN }.`, FINISHER));

  assert.deepEqual(getNames(hookRun), ['names.md', 'python.md', 'tests.md', 'typescript.md']);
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

test('reads a path with too many choices in nested braces as it is written', (t) => {
  const nested = `\`src/${ '{a,'.repeat(30) }b${ '}'.repeat(30) }.ts\``;

  assert.deepEqual(getGiven(t, `Change only ${ nested }.`), ['names.md', 'typescript.md']);
});

test('reads a long prompt of many braces before its time limit', (t) => {
  const numbers = 'a,b,c,d,e,f,g,h,i,j,k,l,m,n,o,p,q,r,s,t,u,v,w';
  const prompt = `${ 'so '.repeat(60000) }change only src/${ `{${ numbers }}`.repeat(4) }.ts, `
    + `src/${ '{a,b}'.repeat(40) }.ts\n\n${ 'no '.repeat(60000) }`;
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
  return spawnWithInput(process.execPath, [MAIN], {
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

// A machine whose project is a repository that tracks the paths.
function makeTracked(
  t: TestContext, paths: readonly string[], files: readonly TempFile[] = [],
): Machine {
  const tracked = paths.map((path) => ({ path, text: '' }));
  const machine = makeMachine(t, { project: [...RULES, ...files, ...tracked] });

  initRepo(machine.projectDir, []);
  runGit(['add', '--', ...paths], machine.projectDir);

  return machine;
}

function writeFiles(root: string, files: readonly TempFile[]): void {
  for (const { path, text } of files) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}
