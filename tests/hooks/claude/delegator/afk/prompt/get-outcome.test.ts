import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import {
  getOutcome,
  type Input,
} from '../../../../../../hooks/claude/delegator/afk/prompt/get-outcome.ts';
import {
  getPromptPath,
} from '../../../../../../hooks/claude/delegator/afk/state/get-run-state-path.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { makeAfkRun } from '../helpers/make-afk-run.ts';

const SESSION_ID = 's1';
const TIME = '2026-11-30T11:23:04.539Z';
const TYPED = '/afk --hours 3 it\'s "done" when $HOME; echo `x` passes';

test('writes an /afk prompt as typed, quotes, $, ; and backticks whole', (t) => {
  const input = makeInput(t, TYPED);

  assert.deepEqual(getOutcome(input), { kind: 'silence' });
  assert.deepEqual(readPromptFile(input), {
    time: TIME,
    prompt: TYPED,
    projectRoot: input.projectRoot,
    recordDirectory: join(String(input.env.CLAUDE_CONFIG_DIR), '.yapus', 'decisions'),
  });
});

test('writes the record directory under .claude in HOME with no CLAUDE_CONFIG_DIR', (t) => {
  const input = makeInput(t, '/afk finish it');
  const home = makeTempDir(t);

  getOutcome({ ...input, env: { ...input.env, CLAUDE_CONFIG_DIR: '', HOME: home } });

  assert.equal(
    readPromptFile(input).recordDirectory,
    join(home, '.claude', '.yapus', 'decisions'),
  );
});

test('writes the prompt with no record directory when the environment names none', (t) => {
  const input = makeInput(t, '/afk finish it');
  const env = { ...input.env, CLAUDE_CONFIG_DIR: '', HOME: '' };

  assert.deepEqual(getOutcome({ ...input, env }), { kind: 'silence' });
  assert.deepEqual(Object.keys(readPromptFile(input)), ['time', 'prompt', 'projectRoot']);
});

test('writes the prompt with no record directory for a relative CLAUDE_CONFIG_DIR', (t) => {
  const input = makeInput(t, '/afk finish it');
  const env = { ...input.env, CLAUDE_CONFIG_DIR: '.claude' };

  assert.deepEqual(getOutcome({ ...input, env }), { kind: 'silence' });
  assert.deepEqual(Object.keys(readPromptFile(input)), ['time', 'prompt', 'projectRoot']);
});

test('writes a /delegator:afk prompt as typed', (t) => {
  const input = makeInput(t, '/delegator:afk finish the slice');

  getOutcome(input);

  assert.equal(readPromptFile(input).prompt, '/delegator:afk finish the slice');
});

test('writes nothing for a prompt that is not /afk', (t) => {
  const inputs = [
    makeInput(t, 'please /afk later'),
    makeInput(t, '/afkx now'),
    makeInput(t, '/agent-limit 150'),
  ];

  assert.deepEqual(inputs.map((input) => getOutcome(input)), [
    { kind: 'silence' },
    { kind: 'silence' },
    { kind: 'silence' },
  ]);
  assert.deepEqual(inputs.map((input) => existsSync(getPath(input))), [false, false, false]);
});

test('blocks a start in plan mode and writes nothing', (t) => {
  const input = makeInput(t, '/afk finish it', 'plan');

  assert.deepEqual(getOutcome(input), {
    kind: 'block',
    detail: '/afk does not start in plan mode, where the run would wait on the plan approval; '
      + 'leave plan mode with shift+tab, then type /afk again',
  });
  assert.equal(existsSync(getPath(input)), false);
});

test('blocks a start outside a git work tree', (t) => {
  const input = { ...makeInput(t, '/afk finish it'), projectRoot: makeTempDir(t) };

  assert.deepEqual(getOutcome(input), {
    kind: 'block',
    detail: '/afk starts only in a git work tree, since its restore point is a git commit; '
      + 'open the session in a repository',
  });
  assert.equal(existsSync(getPath(input)), false);
});

test('blocks a start while a merge is in progress', (t) => {
  const input = makeInput(t, '/afk finish it');
  const root = String(input.projectRoot);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'one'], root);
  runGit(['switch', '--quiet', '--create', 'side'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'two'], root);
  runGit(['switch', '--quiet', '-'], root);
  runGit(['merge', '--quiet', '--no-commit', '--no-ff', 'side'], root);

  assert.deepEqual(getOutcome(input), {
    kind: 'block',
    detail: '/afk does not start while a merge is in progress; finish or abort it, then type '
      + '/afk again',
  });
});

test('starts in auto mode', (t) => {
  const input = makeInput(t, '/afk finish it', 'auto');

  assert.deepEqual(getOutcome(input), { kind: 'silence' });
  assert.equal(readPromptFile(input).prompt, '/afk finish it');
});

test('starts in default, acceptEdits, dontAsk and bypassPermissions modes', (t) => {
  const inputs = [
    makeInput(t, '/afk a', 'default'),
    makeInput(t, '/afk b', 'acceptEdits'),
    makeInput(t, '/afk c', 'dontAsk'),
    makeInput(t, '/afk d', 'bypassPermissions'),
  ];

  assert.deepEqual(inputs.map((input) => getOutcome(input)), [
    { kind: 'silence' },
    { kind: 'silence' },
    { kind: 'silence' },
    { kind: 'silence' },
  ]);
  assert.deepEqual(
    inputs.map((input) => readPromptFile(input).prompt),
    ['/afk a', '/afk b', '/afk c', '/afk d'],
  );
});

test('writes /afk off in plan mode outside a git work tree, since it starts nothing', (t) => {
  const input = { ...makeInput(t, '/afk off', 'plan'), projectRoot: makeTempDir(t) };

  assert.deepEqual(getOutcome(input), { kind: 'silence' });
  assert.equal(readPromptFile(input).prompt, '/afk off');
});

test('blocks an /afk prompt when the data dir is not set', (t) => {
  const input = { ...makeInput(t, '/afk finish it'), dataDir: undefined };

  assert.deepEqual(getOutcome(input), {
    kind: 'block',
    detail: 'CLAUDE_PLUGIN_DATA is not set; /afk cannot run; reinstall the plugin',
  });
});

test('blocks an /afk prompt when the project directory is relative', (t) => {
  const input = { ...makeInput(t, '/afk finish it'), projectRoot: 'work/app' };

  assert.deepEqual(getOutcome(input), {
    kind: 'block',
    detail: 'CLAUDE_PROJECT_DIR is not an absolute directory; /afk cannot run',
  });
});

test('fails naming stdin that is not a submitted prompt', (t) => {
  const input = { ...makeInput(t, ''), stdinText: '{' };

  assert.deepEqual(getOutcome(input), {
    kind: 'failure',
    detail: 'stdin is not JSON; an /afk prompt would not be read',
  });
});

test('writes the linked worktree a start\'s cwd lies in as its work root', (t) => {
  const { main, worktree } = makeWorktree(t);
  const cwd = join(worktree, 'src');
  const input = makeInputAt(t, '/afk finish it', { projectRoot: main, cwd });

  assert.deepEqual(getOutcome(input), { kind: 'silence' });
  assert.deepEqual(
    [readPromptFile(input).projectRoot, readPromptFile(input).workRoot],
    [main, worktree],
  );
});

test('writes no work root for no cwd, its own work tree, another repository or none', (t) => {
  const { main } = makeWorktree(t);
  const inputs = [
    makeInputAt(t, '/afk a', { projectRoot: main, cwd: undefined }),
    makeInputAt(t, '/afk b', { projectRoot: main, cwd: main }),
    makeInputAt(t, '/afk c', { projectRoot: main, cwd: makeTempRepo(t) }),
    makeInputAt(t, '/afk d', { projectRoot: main, cwd: makeTempDir(t) }),
  ];

  assert.deepEqual(
    inputs.map((input) => getOutcome(input)),
    [{ kind: 'silence' }, { kind: 'silence' }, { kind: 'silence' }, { kind: 'silence' }],
  );
  assert.deepEqual(
    inputs.map((input) => Object.keys(readPromptFile(input))),
    Array.from({ length: 4 }, () => ['time', 'prompt', 'projectRoot', 'recordDirectory']),
  );
  assert.deepEqual(
    inputs.map((input) => readPromptFile(input).projectRoot),
    [main, main, main, main],
  );
});

test('writes no work root for /afk off and /afk undo from a linked worktree', (t) => {
  const { main, worktree } = makeWorktree(t);
  const inputs = [
    makeInputAt(t, '/afk off', { projectRoot: main, cwd: worktree }),
    makeInputAt(t, '/afk undo', { projectRoot: main, cwd: worktree }),
  ];

  inputs.forEach((input) => getOutcome(input));

  assert.deepEqual(
    inputs.map((input) => Object.keys(readPromptFile(input))),
    [
      ['time', 'prompt', 'projectRoot', 'recordDirectory'],
      ['time', 'prompt', 'projectRoot', 'recordDirectory'],
    ],
  );
});

test('blocks a start whose cwd lies in a linked worktree with a rebase in progress', (t) => {
  const { main, worktree } = makeWorktree(t);
  const input = makeInputAt(t, '/afk finish it', { projectRoot: main, cwd: worktree });

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'side'], worktree);
  assert.throws(() => runGit(['rebase', '--quiet', '--exec', 'false', 'HEAD~1'], worktree));

  assert.deepEqual(getOutcome(input), {
    kind: 'block',
    detail: '/afk does not start while a rebase is in progress; finish or abort it, then type '
      + '/afk again',
  });
  assert.equal(existsSync(getPath(input)), false);
});

// A main checkout whose first commit holds src/notes.txt and a linked
// worktree of it on the branch side, in a temporary directory apart from it.
function makeWorktree(t: TestContext): { readonly main: string; readonly worktree: string } {
  const run = makeAfkRun(t, {
    files: [{ path: 'src/notes.txt', text: 'notes\n' }],
    worktreeBranch: 'side',
  });

  return { main: run.projectRoot, worktree: run.workRoot };
}

// An input whose payload names cwd, left out when undefined, in a session
// opened in projectRoot.
function makeInputAt(
  t: TestContext,
  prompt: string,
  roots: { readonly projectRoot: string; readonly cwd: string | undefined },
): Input {
  const payload = { session_id: SESSION_ID, prompt, cwd: roots.cwd };

  return {
    ...makeInput(t, prompt),
    stdinText: JSON.stringify(payload),
    projectRoot: roots.projectRoot,
  };
}

function makeInput(t: TestContext, prompt: string, permissionMode = 'default'): Input {
  const payload = { session_id: SESSION_ID, prompt, permission_mode: permissionMode };

  return {
    stdinText: JSON.stringify(payload),
    dataDir: makeTempDir(t),
    projectRoot: makeTempRepo(t),
    env: { ...process.env, CLAUDE_CONFIG_DIR: makeTempDir(t) },
    time: TIME,
  };
}

function getPath(input: Input): string {
  return getPromptPath(String(input.dataDir), SESSION_ID);
}

function readPromptFile(input: Input): Record<string, unknown> {
  const fields: unknown = JSON.parse(readFileSync(getPath(input), 'utf8'));

  assert.ok(isRecord(fields));

  return fields;
}
