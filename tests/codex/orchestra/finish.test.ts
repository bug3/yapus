import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { runCheck } from '../../../hooks/codex/orchestra/commands/run-check.ts';
import { reserve, settle, snapshot } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { author as reviewAuthor } from '../../../hooks/codex/orchestra/jobs/observe-proposal.ts';
import { finishSlice } from '../../../hooks/codex/orchestra/plans/finish-slice.ts';
import { type Location, sliceState } from '../../../hooks/codex/orchestra/plans/slice-state.ts';
import { readChange } from '../../../hooks/codex/orchestra/review/read-change.ts';
import { sources } from '../../../hooks/codex/orchestra/roles/sources.ts';
import { landFolder, openFolder } from '../../../hooks/codex/orchestra/worker/job-folder.ts';
import { readRecord } from '../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { getFirstLine } from '../../../hooks/shared/get-first-line.ts';
import { getGitEnv, runGit } from '../../helpers/run-git.ts';
import { type Lab, makeLab } from '../fixtures/make-lab.ts';

const PLAN = '.yapus/plans/2026-12/cache/plan.md';
const ARGS = [PLAN, 'S1', 'feat(project): add the first slice'] as const;
const JOB = { generation: 1, limit: 10, capacity: 2, slice: 'S1' } as const;
const DONE = { state: 'completed', generation: 1 } as const;
const CHECK = [process.execPath, '--version'] as const;
const APPROVE = { verdict: 'APPROVE', thread: 'independent' } as const;
const UNOBSERVED =
  'Review the observed finisher proposal, or the commits of a committed finisher landed with git cherry-pick --no-commit, for this slice and plan revision';
// Longer than the 2000 ms a lock waits by default in with-lock.ts.
const HELD_MS = 2500;
const PROPOSAL = { verdict: 'PROPOSAL', thread: 'author' } as const;
const LATER = 'export const answer = 43;\n';
const UNAPPROVED = 'Stage the slice alone, run its check and obtain APPROVE on that tree';
// The start of a shell command that writes another writer's commit over HEAD
// with the tree that follows it, and prints its id.
const ANOTHER = 'git commit-tree -p HEAD -m "test(tests): add another commit"';

// A linked worktree whose staged slice S1 holds all that a finish asks for: the
// plan's GO, a passed check, an observed proposal and an independent APPROVE.
function approvedSlice(t: TestContext) {
  const lab = makeLab(t);
  const cwd = join(lab.root, 'linked');
  const directory = join(lab.root, 'controller');
  const where = { cwd, directory, env: lab.env };
  const steps = [{ id: 'S1', files: ['src/letters.ts', 'src/words.ts'], needs: [] }];

  runGit(['worktree', 'add', '-qb', 'feat/linked', cwd], lab.cwd);
  mkdirSync(join(lab.cwd, dirname(PLAN)), { recursive: true });
  writeFileSync(join(lab.cwd, PLAN),
    `# Plan\n\n\`\`\`yapus-slices\n${ JSON.stringify(steps) }\n\`\`\`\n`);
  settle(directory, reserve(directory, {
    ...JOB, role: 'plan-reviewer', call: 'plan', tree: sources(lab.cwd, [PLAN]).tree,
    paths: [PLAN],
  }).id, { ...DONE, verdict: 'GO' });
  writeFileSync(join(cwd, 'src/words.ts'), 'export const answer = 42;\n');
  runGit(['add', 'src/words.ts'], cwd);
  runCheck(directory, CHECK, where);

  const step = sliceState(where, PLAN, 'S1');
  const writer = reserve(directory, {
    ...JOB, role: 'finisher', call: 'writer', tree: 'inputs', paths: ['src/words.ts'],
    planDigest: step.digest,
  });
  const reviewer = reserve(directory, {
    ...JOB, role: 'diff-reviewer', call: 'review', tree: readChange(cwd, lab.env).tree,
    author: writer.id,
  });

  settle(directory, writer.id, { ...DONE, verdict: 'PROPOSAL', thread: 'author' });
  settle(directory, reviewer.id, { ...DONE, verdict: 'APPROVE', thread: 'independent' });

  return {
    lab, cwd, where, receipt: step.path, head: runGit(['rev-parse', 'HEAD'], cwd).trim(),
    staged: runGit(['write-tree'], cwd).trim(), writer: writer.id, digest: step.digest,
  };
}

type Approved = ReturnType<typeof approvedSlice>;

// A linked worktree with the plan's GO and a finisher job of slice S1 that committed the
// slice in its own folder, its commits fetched and landed with git cherry-pick --no-commit,
// then checked.
function committedSlice(t: TestContext) {
  const lab = makeLab(t);
  const cwd = join(lab.root, 'linked');
  const directory = join(lab.root, 'controller');
  const where = { cwd, directory, env: lab.env };
  const steps = [{ id: 'S1', files: ['src/letters.ts', 'src/words.ts'], needs: [] }];

  runGit(['worktree', 'add', '-qb', 'feat/linked', cwd], lab.cwd);
  mkdirSync(join(lab.cwd, dirname(PLAN)), { recursive: true });
  writeFileSync(join(lab.cwd, PLAN),
    `# Plan\n\n\`\`\`yapus-slices\n${ JSON.stringify(steps) }\n\`\`\`\n`);
  settle(directory, reserve(directory, {
    ...JOB, role: 'plan-reviewer', call: 'plan', tree: sources(lab.cwd, [PLAN]).tree,
    paths: [PLAN],
  }).id, { ...DONE, verdict: 'GO' });

  const step = sliceState(where, PLAN, 'S1');
  const { id } = reserve(directory, {
    ...JOB, role: 'finisher', call: 'writer', tree: 'inputs', paths: ['src/words.ts'],
    plan: PLAN, planDigest: step.digest,
  });
  const opened = openFolder({ initial: cwd, env: lab.env, directory, job: id, role: 'finisher' });

  assert.equal(opened.kind, 'opened', opened.kind === 'refused' ? opened.reason : '');

  const { folder } = opened;

  writeFileSync(join(folder.tree, 'src/words.ts'), 'export const answer = 42;\n');
  runGit(['commit', '-qam', 'feat(project): add the answer'], folder.tree);

  const landing = landFolder(folder, cwd, lab.env);

  settle(directory, id, { ...DONE, verdict: 'COMMITTED', thread: 'author',
    folder: { ...folder, ...landing } });
  runGit(['cherry-pick', '--no-commit', `${ folder.base }..${ landing.ref }`], cwd);
  runCheck(directory, CHECK, where);

  return { lab, cwd, where, receipt: step.path, writer: id };
}

function stage(slice: Approved, file: string, text: string): void {
  writeFileSync(join(slice.cwd, file), text);
  runGit(['add', file], slice.cwd);
}

// One more review of the change as it stands now, later in the ledger than the
// slice's APPROVE, with the fields and the answer the caller gives.
function reviewAgain(
  slice: Pick<Approved, 'lab' | 'cwd' | 'where'>,
  request: Partial<Parameters<typeof reserve>[1]>,
  answer: Partial<Parameters<typeof settle>[2]>,
): void {
  const { lab, cwd, where: { directory } } = slice;
  const { id } = reserve(directory, {
    ...JOB, role: 'diff-reviewer', call: `job ${ String(snapshot(directory).jobs.length) }`,
    tree: readChange(cwd, lab.env).tree, ...request,
  });

  settle(directory, id, { ...DONE, ...answer });
}

// One more finisher job of the slice and its plan revision, with the fields and
// the answer the caller gives. Returns its id for a review to name as its author.
function proposeAgain(
  slice: Approved,
  request: Partial<Parameters<typeof reserve>[1]>,
  answer: Partial<Parameters<typeof settle>[2]>,
): string {
  const { digest, where: { directory } } = slice;
  const { id } = reserve(directory, {
    ...JOB, role: 'finisher', call: `job ${ String(snapshot(directory).jobs.length) }`,
    tree: 'inputs', paths: ['src/words.ts'], planDigest: digest, ...request,
  });

  settle(directory, id, { ...DONE, ...answer });

  return id;
}

function addHook(lab: Lab, name: string, script: string): void {
  const hooks = join(lab.cwd, '.git/hooks');

  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, name), `#!/bin/sh\n${ script }\n`, { mode: 0o755 });
}

// The lab's environment with a git ahead of the real one on PATH, which runs
// script, the real git on its PATH, before each command that holds the word.
function gitWith(lab: Lab, word: string, script: string): NodeJS.ProcessEnv {
  const bin = join(lab.root, 'bin');

  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nPATH=\${PATH#*:}\ncase " $* " in *" ${ word } "*) ${
    script } ;; esac\nexec git "$@"\n`, { mode: 0o755 });

  return { ...lab.env, PATH: `${ bin }:${ lab.env.PATH ?? '' }` };
}

// Holds what this process writes to stderr until the test ends; the function
// returned gives what was written so far.
function caught(t: TestContext): () => string {
  const write = t.mock.method(process.stderr, 'write', () => true);

  return () => write.mock.calls.map((call) => String(call.arguments[0])).join('');
}

// The line finishSlice refuses with.
function refusal(where: Location): string {
  try {
    finishSlice(where, ARGS);
  } catch (error) {
    return getFirstLine(error);
  }

  return 'No refusal';
}

test('the parent verifies the plan, staged scope, test and fresh review before a local commit',
  (t) => {
    const lab = makeLab(t);
    const cwd = join(lab.root, 'linked');
    const directory = join(lab.root, 'controller');
    const plan = '.yapus/plans/2026-12/cache/plan.md';
    const where = { cwd, directory, env: lab.env };
    const steps = [
      { id: 'S1', files: ['src/words.ts'], needs: [] },
      { id: 'S2', files: ['tests/words.ts'], needs: ['S1'] },
    ];
    const args = [plan, 'S1', 'feat(project): add the first slice'];
    const review = (role: string, verdict: string, tree: string) => {
      const job = reserve(directory, {
        call: role, role, tree, generation: 1, limit: 10, capacity: 2,
        paths: [plan], slice: 'S1',
      });

      const answer = { state: 'completed', generation: 1, verdict } as const;

      assert.equal(settle(directory, job.id, answer), true);
    };

    runGit(['worktree', 'add', '-qb', 'feat/linked', cwd], lab.cwd);
    mkdirSync(join(lab.cwd, dirname(plan)), { recursive: true });
    writeFileSync(join(lab.cwd, plan),
      `# Plan\n\n\`\`\`yapus-slices\n${ JSON.stringify(steps) }\n\`\`\`\n`);
    assert.throws(() => sliceState(where, plan, 'S1'), /GO/);
    review('plan-reviewer', 'GO', sources(lab.cwd, [plan]).tree);
    assert.throws(() => sliceState(where, plan, 'S2'), /dependency/);
    writeFileSync(join(cwd, 'src/words.ts'), 'export const answer = 42;\n');
    runGit(['add', 'src/words.ts'], cwd);
    runCheck(directory, [process.execPath, '--version'], where);
    assert.throws(() => finishSlice(where, args), /APPROVE/);
    review('diff-reviewer', 'APPROVE', readChange(cwd, lab.env).tree);
    assert.throws(() => finishSlice(where, args), /finisher/);
    const step = sliceState(where, plan, 'S1');
    const writer = reserve(directory, {
      role: 'finisher', call: 'writer', tree: 'inputs', generation: 1, limit: 10,
      paths: ['src/words.ts'], slice: 'S1', capacity: 2, planDigest: step.digest,
    });
    const approved = reserve(directory, {
      role: 'diff-reviewer', call: 'review-writer', tree: readChange(cwd, lab.env).tree,
      author: writer.id, slice: 'S1', generation: 1, limit: 10, capacity: 2,
    });

    settle(directory, writer.id, {
      state: 'completed', verdict: 'PROPOSAL', generation: 1, thread: 'author',
    });
    settle(directory, approved.id, {
      state: 'completed', verdict: 'APPROVE', generation: 1, thread: 'independent',
    });

    const commit = finishSlice(where, args);

    assert.equal(commit, runGit(['rev-parse', 'HEAD'], cwd).trim());
    assert.notEqual(commit, runGit(['rev-parse', 'HEAD'], lab.cwd).trim());
    assert.equal(sliceState(where, plan, 'S2').slice.id, 'S2');
    assert.throws(() => finishSlice(where, args), /already/);
  });

test('a finish whose commit hook changes the tree keeps the commit and writes no completion',
  (t) => {
    const { lab, cwd, where, receipt, head, staged } = approvedSlice(t);

    addHook(lab, 'pre-commit', "printf 'hooked\\n' >> src/words.ts && git add src/words.ts");

    const message = refusal(where);
    const commit = runGit(['rev-parse', 'HEAD'], cwd).trim();
    const tree = runGit(['rev-parse', 'HEAD^{tree}'], cwd).trim();

    assert.equal(message,
      `A commit hook or a later staging changed the tree: commit ${ commit } holds ${ tree }, not the approved ${ staged }, so the slice has no completion. The commit and the index stay. Undo it with git reset --soft ${ head }; a finish of the staged result then asks for one observed finisher proposal that wrote it exactly or one committed finisher whose landed commits hold it exactly, a check and an APPROVE of that tree`);
    assert.equal(runGit(['rev-parse', 'HEAD^'], cwd).trim(), head);
    assert.equal(runGit(['status', '--porcelain'], cwd), '');
    assert.equal(existsSync(receipt), false);
  });

test('a finish after the undo of a hook-changed commit asks for a proposal of the staged result',
  (t) => {
    const slice = approvedSlice(t);
    const { lab, cwd, where, head, writer } = slice;
    const { directory, env } = where;

    // The record observe-proposal.ts keeps of the slice's proposal, as applied.
    writeRecord(join(directory, 'author.json'), {
      id: writer, revision: `${ head }\n`, paths: ['src/words.ts'],
      result: sources(cwd, ['src/words.ts'], true).tree,
    });
    addHook(lab, 'pre-commit', "printf 'hooked\\n' >> src/words.ts && git add src/words.ts");
    assert.match(refusal(where), /^A commit hook or a later staging changed the tree: /);
    runGit(['reset', '-q', '--soft', head], cwd);
    rmSync(join(lab.cwd, '.git/hooks/pre-commit'));
    runCheck(directory, CHECK, where);
    reviewAgain(slice,
      reviewAuthor(directory, readChange(cwd, env).paths, { initial: cwd, env }), APPROVE);

    assert.equal(refusal(where), UNOBSERVED);
  });

test('a finish whose commit fails while another writer commits names no undo of that commit',
  (t) => {
    const { lab, cwd, where, receipt, head } = approvedSlice(t);

    addHook(lab, 'pre-commit',
      `git update-ref HEAD "$(${ ANOTHER } HEAD^{tree})"; echo 'no commit here' >&2; exit 1`);

    const message = refusal(where);
    const commit = runGit(['rev-parse', 'HEAD'], cwd).trim();

    assert.equal(message,
      `git commit exited 1 (no commit here) and HEAD moved from ${ head } to ${ commit }, a commit the finish cannot show it made, so the slice has no completion. The finish resets neither HEAD nor the index. Read git show ${ commit } before any undo`);
    assert.equal(runGit(['rev-parse', 'HEAD^'], cwd).trim(), head);
    assert.equal(existsSync(receipt), false);
  });

test('a finish cut off while another writer commits names no undo of that commit', (t) => {
  const { lab, cwd, where, receipt, head } = approvedSlice(t);
  const env = gitWith(lab, 'commit',
    `git update-ref HEAD "$(${ ANOTHER } "$(git write-tree)")"; kill -TERM $$`);
  const message = refusal({ ...where, env });
  const commit = runGit(['rev-parse', 'HEAD'], cwd).trim();

  assert.match(message, /^git commit gave no exit code \(.*SIGTERM; limit 30 s\) and HEAD /);
  assert.match(message, new RegExp(
    ` and HEAD moved from ${ head } to ${ commit }, a commit the finish cannot show it made, so the slice has no completion\\. The finish resets neither HEAD nor the index\\. Read git show ${ commit } before any undo$`,
  ));
  assert.equal(runGit(['rev-parse', 'HEAD^'], cwd).trim(), head);
  assert.equal(existsSync(receipt), false);
});

test('a finish commits the approved index when its environment names another index', (t) => {
  const { lab, cwd, where, receipt, staged } = approvedSlice(t);
  const other = { GIT_INDEX_FILE: join(lab.root, 'index') };
  const helper = { ...getGitEnv(process.env), ...other };

  execFileSync('git', ['read-tree', 'HEAD'], { cwd, env: helper, timeout: 10000 });

  const commit = finishSlice({ ...where, env: { ...lab.env, ...other } }, ARGS);

  assert.equal(runGit(['rev-parse', `${ commit }^{tree}`], cwd).trim(), staged);
  assert.equal(existsSync(receipt), true);
});

test('a finish leaves the pathspecs of a commit hook their wildcards', (t) => {
  const { lab, where } = approvedSlice(t);
  const seen = join(lab.root, 'seen');

  addHook(lab, 'pre-commit', `git diff --cached --name-only -- 'src/*.ts' > '${ seen }'`);
  finishSlice(where, ARGS);

  assert.equal(readFileSync(seen, 'utf8'), 'src/words.ts\n');
});

test('a finish whose commit command is cut off after its commit names the commit that landed',
  (t) => {
    const { lab, cwd, where, receipt, head } = approvedSlice(t);
    const env = gitWith(lab, 'commit', 'git "$@"; kill -TERM $$');
    const message = refusal({ ...where, env });
    const commit = runGit(['rev-parse', 'HEAD'], cwd).trim();

    assert.match(message, /^git commit gave no exit code \(.*SIGTERM; limit 30 s\) and HEAD /);
    assert.match(message, new RegExp(
      ` and HEAD moved from ${ head } to ${ commit }, a commit the finish cannot show it made, so the slice has no completion\\. The finish resets neither HEAD nor the index\\. Read git show ${ commit } before any undo$`,
    ));
    assert.equal(runGit(['rev-parse', 'HEAD^'], cwd).trim(), head);
    assert.equal(existsSync(receipt), false);
  });

test('a finish whose commit command is cut off before any commit names that none landed', (t) => {
  const { lab, cwd, where, receipt, head, staged } = approvedSlice(t);
  const env = gitWith(lab, 'commit', 'kill -TERM $$');

  assert.match(refusal({ ...where, env }),
    /^git commit gave no exit code \(.*SIGTERM; limit 30 s\) and no commit /);
  assert.equal(runGit(['rev-parse', 'HEAD'], cwd).trim(), head);
  assert.equal(runGit(['write-tree'], cwd).trim(), staged);
  assert.equal(existsSync(receipt), false);
});

test('a finish that finds a second commit over its own names both ends of the move', (t) => {
  const { lab, cwd, where, receipt, head } = approvedSlice(t);
  const second = 'git commit -q --allow-empty -m "test(tests): add a second commit"';
  const env = gitWith(lab, 'commit', `git "$@"; exec ${ second }`);
  const message = refusal({ ...where, env });
  const commit = runGit(['rev-parse', 'HEAD'], cwd).trim();

  assert.match(message, new RegExp(`^HEAD moved from ${ head } to ${ commit }, which is not`));
  assert.equal(runGit(['rev-parse', 'HEAD~2'], cwd).trim(), head);
  assert.equal(existsSync(receipt), false);
});

test('a finish whose index is staged again after its approval was read commits nothing', (t) => {
  const { lab, cwd, where, receipt, head } = approvedSlice(t);
  const late = "printf 'late\\n' >> src/words.ts; git add src/words.ts";
  const env = gitWith(lab, 'diff --quiet', late);

  assert.match(refusal({ ...where, env }), /^The staged tree changed while its approval was read\. /);
  assert.equal(runGit(['rev-parse', 'HEAD'], cwd).trim(), head);
  assert.match(runGit(['show', ':src/words.ts'], cwd), /late\n$/);
  assert.equal(existsSync(receipt), false);
});

test('a finish whose HEAD moved after its check was read commits nothing', (t) => {
  const { lab, cwd, where, receipt, head, staged } = approvedSlice(t);
  const env = gitWith(lab, 'diff --quiet', `git update-ref HEAD "$(${ ANOTHER } HEAD^{tree})"`);
  const message = refusal({ ...where, env });
  const moved = runGit(['rev-parse', 'HEAD'], cwd).trim();

  assert.equal(message,
    `HEAD moved from ${ head } to ${ moved } after the check and the review were read, so the finish commits nothing. Run the slice's check again and obtain APPROVE on that tree`);
  assert.equal(runGit(['rev-parse', 'HEAD^'], cwd).trim(), head);
  assert.equal(runGit(['write-tree'], cwd).trim(), staged);
  assert.equal(existsSync(receipt), false);
});

test('a finish whose commit hook refuses the commit names the reason the hook wrote', (t) => {
  const { lab, cwd, where, receipt, head } = approvedSlice(t);

  addHook(lab, 'pre-commit', "echo 'no commit on a Friday' >&2; exit 1");

  assert.equal(refusal(where),
    'git commit exited 1 (no commit on a Friday) and no commit landed. The finish resets neither HEAD nor the index. Remove the cause and finish again');
  assert.equal(runGit(['rev-parse', 'HEAD'], cwd).trim(), head);
  assert.equal(existsSync(receipt), false);
});

test('a finish passes all that a passing commit hook wrote to stderr', (t) => {
  const { lab, where, receipt } = approvedSlice(t);

  addHook(lab, 'pre-commit', "printf 'one\\ntwo\\nthree\\n' >&2");

  const stderr = caught(t);

  assert.equal(refusal(where), 'No refusal');
  assert.equal(stderr(), 'one\ntwo\nthree\n');
  assert.equal(existsSync(receipt), true);
});

test('a finish passes all that a refusing commit hook wrote to stderr', (t) => {
  const { lab, where } = approvedSlice(t);

  addHook(lab, 'pre-commit', "printf 'one\\ntwo\\nthree\\n' >&2; exit 1");

  const stderr = caught(t);

  assert.match(refusal(where), /^git commit exited 1 \(one\) and no commit landed\. /);
  assert.equal(stderr(), 'one\ntwo\nthree\n');
});

test('a finish passes all that a commit hook wrote to stderr before it cut the commit off',
  (t) => {
    const { lab, where } = approvedSlice(t);

    addHook(lab, 'pre-commit', "printf 'one\\ntwo\\nthree\\n' >&2; kill -TERM $PPID");

    const stderr = caught(t);

    assert.match(refusal(where), /^git commit gave no exit code \(.*SIGTERM; limit 30 s\) and no /);
    assert.equal(stderr(), 'one\ntwo\nthree\n');
  });

test('a finish commits with the author its environment names', (t) => {
  const { lab, cwd, where } = approvedSlice(t);
  const author = { GIT_AUTHOR_NAME: 'Env Author', GIT_AUTHOR_EMAIL: 'env@example.invalid' };
  const commit = finishSlice({ ...where, env: { ...lab.env, ...author } }, ARGS);

  assert.equal(runGit(['log', '-1', '--format=%an <%ae>', commit], cwd),
    'Env Author <env@example.invalid>\n');
});

test('a finish whose review covers a file the last observed proposal did not write says why',
  (t) => {
    const slice = approvedSlice(t);
    const { cwd, where, head, writer } = slice;
    const { directory, env } = where;

    stage(slice, 'src/letters.ts', "export const first = 'a';\n");
    runCheck(directory, CHECK, where);
    // The record observe-proposal.ts keeps: the proposal applied last, with its files alone.
    writeRecord(join(directory, 'author.json'), {
      id: writer, revision: `${ head }\n`, paths: ['src/words.ts'],
      result: sources(cwd, ['src/words.ts'], true).tree,
    });
    reviewAgain(slice,
      reviewAuthor(directory, readChange(cwd, env).paths, { initial: cwd, env }), APPROVE);

    assert.equal(refusal(where),
      'The review covers src/letters.ts, src/words.ts, but the last observed proposal wrote src/words.ts, and a review has an author only when one proposal wrote exactly its files or one committed finisher\'s commits hold them. Restore the reviewed files from HEAD, which discards their edits, apply one finisher proposal that holds the slice\'s whole change or land one committed finisher\'s commits, then stage, check and review it');
    assert.equal(runGit(['rev-parse', 'HEAD'], cwd).trim(), head);
  });

test('a finish whose reviewed files changed after their observed proposal asks for that proposal',
  (t) => {
    const slice = approvedSlice(t);
    const { cwd, where, head, writer } = slice;
    const { directory, env } = where;

    writeRecord(join(directory, 'author.json'), {
      id: writer, revision: `${ head }\n`, paths: ['src/words.ts'], result: 'as proposed',
    });
    reviewAgain(slice,
      reviewAuthor(directory, readChange(cwd, env).paths, { initial: cwd, env }), APPROVE);

    assert.equal(refusal(where), UNOBSERVED);
  });

test('a finish that starts while another holds the lock for its commit waits and commits', (t) => {
  const { where, receipt } = approvedSlice(t);
  const lock = join(dirname(receipt), 'write.lock');
  const release =
    `setTimeout(() => require('node:fs').rmdirSync(${ JSON.stringify(lock) }), ${ String(HELD_MS) })`;

  // The lock of a finish ahead, which another process holds and then releases.
  mkdirSync(lock, { recursive: true });
  spawn(process.execPath, ['-e', release], { stdio: 'ignore' });

  assert.equal(refusal(where), 'No refusal');
  assert.equal(existsSync(receipt), true);
});

test('a finish whose last review of the staged tree asks for rework asks for an APPROVE', (t) => {
  const slice = approvedSlice(t);

  reviewAgain(slice, { author: slice.writer }, { ...APPROVE, verdict: 'REWORK' });

  assert.equal(refusal(slice.where), UNAPPROVED);
});

test('a finish whose last review of the staged tree did not complete asks for an APPROVE', (t) => {
  const slice = approvedSlice(t);

  reviewAgain(slice, { author: slice.writer }, { ...APPROVE, state: 'failed' });

  assert.equal(refusal(slice.where), UNAPPROVED);
});

test('a finish whose staged tree changed after its review asks for an APPROVE of it', (t) => {
  const slice = approvedSlice(t);

  stage(slice, 'src/words.ts', LATER);
  runCheck(slice.where.directory, CHECK, slice.where);

  assert.equal(refusal(slice.where), UNAPPROVED);
});

test('a finish whose staged tree has the APPROVE of another slice alone asks for its own', (t) => {
  const slice = approvedSlice(t);

  stage(slice, 'src/words.ts', LATER);
  runCheck(slice.where.directory, CHECK, slice.where);
  reviewAgain(slice, { author: slice.writer, slice: 'S2' }, APPROVE);

  assert.equal(refusal(slice.where),
    'The diff review of the staged tree names slice S2, not S1. Start the diff reviewer with the argument slice S1 and obtain APPROVE on that tree');
});

test('a finish whose staged tree has the APPROVE of a review without a slice asks for one with it',
  (t) => {
    const slice = approvedSlice(t);
    const { lab, cwd, writer, where: { directory } } = slice;
    const { generation, limit, capacity } = JOB;

    stage(slice, 'src/words.ts', LATER);
    runCheck(directory, CHECK, slice.where);
    // As dispatch.ts records a diff review started without the argument slice.
    settle(directory, reserve(directory, {
      generation, limit, capacity, role: 'diff-reviewer', call: 'unsliced',
      tree: readChange(cwd, lab.env).tree, author: writer,
    }).id, { ...DONE, ...APPROVE });

    assert.equal(refusal(slice.where),
      'The diff review of the staged tree names no slice, not S1. Start the diff reviewer with the argument slice S1 and obtain APPROVE on that tree');
  });

test('a finish whose staged tree has the APPROVE of a bug hunter alone asks for a diff review',
  (t) => {
    const slice = approvedSlice(t);

    stage(slice, 'src/words.ts', LATER);
    runCheck(slice.where.directory, CHECK, slice.where);
    reviewAgain(slice, { author: slice.writer, role: 'bug-hunter' }, APPROVE);

    assert.equal(refusal(slice.where), UNAPPROVED);
  });

test('a finish whose check failed asks for the check', (t) => {
  const slice = approvedSlice(t);

  runCheck(slice.where.directory, [process.execPath, '-e', 'process.exit(1)'], slice.where);

  assert.equal(refusal(slice.where), UNAPPROVED);
});

test('a finish whose check ran before the last staging asks for the check on that tree', (t) => {
  const slice = approvedSlice(t);

  stage(slice, 'src/words.ts', LATER);
  reviewAgain(slice, { author: slice.writer }, APPROVE);

  assert.equal(refusal(slice.where), UNAPPROVED);
});

test('a finish on a detached HEAD commits nothing', (t) => {
  const slice = approvedSlice(t);

  runGit(['checkout', '-q', '--detach'], slice.cwd);
  runCheck(slice.where.directory, CHECK, slice.where);

  assert.equal(refusal(slice.where), UNAPPROVED);
  assert.equal(runGit(['rev-parse', 'HEAD'], slice.cwd).trim(), slice.head);
});

test('a finish whose staged change holds a file outside the slice asks for the slice alone',
  (t) => {
    const slice = approvedSlice(t);

    stage(slice, 'src/other.ts', LATER);
    runCheck(slice.where.directory, CHECK, slice.where);
    reviewAgain(slice, { author: slice.writer }, APPROVE);

    assert.equal(refusal(slice.where), UNAPPROVED);
  });

test('a finish beside an unstaged edit of a slice file asks for the slice to be staged', (t) => {
  const slice = approvedSlice(t);

  writeFileSync(join(slice.cwd, 'src/words.ts'), LATER);
  runCheck(slice.where.directory, CHECK, slice.where);
  reviewAgain(slice, { author: slice.writer }, APPROVE);

  assert.equal(refusal(slice.where), UNAPPROVED);
});

test('a finish whose review names no author while no proposal was observed asks for one', (t) => {
  const slice = approvedSlice(t);

  reviewAgain(slice, {}, APPROVE);

  assert.equal(refusal(slice.where), UNOBSERVED);
});

test('a finish whose review names a writer that is no finisher asks for a finisher proposal',
  (t) => {
    const slice = approvedSlice(t);

    reviewAgain(slice, { author: proposeAgain(slice, { role: 'builder' }, PROPOSAL) }, APPROVE);

    assert.equal(refusal(slice.where), UNOBSERVED);
  });

test('a finish whose review names the finisher of another slice asks for a proposal of its own',
  (t) => {
    const slice = approvedSlice(t);

    reviewAgain(slice, { author: proposeAgain(slice, { slice: 'S2' }, PROPOSAL) }, APPROVE);

    assert.equal(refusal(slice.where), UNOBSERVED);
  });

test('a finish whose review names a finisher of an earlier plan revision asks for a new proposal',
  (t) => {
    const slice = approvedSlice(t);
    const earlier = proposeAgain(slice, { planDigest: 'earlier' }, PROPOSAL);

    reviewAgain(slice, { author: earlier }, APPROVE);

    assert.equal(refusal(slice.where), UNOBSERVED);
  });

test('a finish whose review names a finisher that did not complete asks for a proposal', (t) => {
  const slice = approvedSlice(t);
  const failed = proposeAgain(slice, {}, { ...PROPOSAL, state: 'failed' });

  reviewAgain(slice, { author: failed }, APPROVE);

  assert.equal(refusal(slice.where), UNOBSERVED);
});

test('a finish whose review names a finisher that returned no proposal asks for one', (t) => {
  const slice = approvedSlice(t);
  const done = proposeAgain(slice, {}, { ...PROPOSAL, verdict: 'DONE' });

  reviewAgain(slice, { author: done }, APPROVE);

  assert.equal(refusal(slice.where), UNOBSERVED);
});

test('a finish whose review names a finisher without a thread asks for an observed proposal',
  (t) => {
    const slice = approvedSlice(t);

    reviewAgain(slice, { author: proposeAgain(slice, {}, { verdict: 'PROPOSAL' }) }, APPROVE);

    assert.equal(refusal(slice.where), UNOBSERVED);
  });

test('a finish whose review ran without a thread asks for an observed review', (t) => {
  const slice = approvedSlice(t);

  reviewAgain(slice, { author: slice.writer }, { verdict: 'APPROVE' });

  assert.equal(refusal(slice.where), UNOBSERVED);
});

test('a finish whose review ran in its writer\'s thread asks for an independent review', (t) => {
  const slice = approvedSlice(t);

  reviewAgain(slice, { author: slice.writer }, { ...APPROVE, thread: 'author' });

  assert.equal(refusal(slice.where), UNOBSERVED);
});

test('leaves a committed finisher unattributed when its plan is missing', (t) => {
  const { lab, cwd, where: { directory, env } } = committedSlice(t);

  rmSync(join(lab.cwd, PLAN));
  assert.deepEqual(reviewAuthor(directory, ['src/words.ts'], { initial: cwd, env }), {});
});

test('keeps the current proposal when a past plan landed the same staged slice', (t) => {
  const slice = committedSlice(t);
  const { lab, cwd, where } = slice;
  const { directory, env } = where;
  const paths = ['src/words.ts'];
  const path = join(lab.cwd, PLAN);

  writeFileSync(path, `${ readFileSync(path, 'utf8') }\nRevised criteria\n`);
  const { digest, path: receipt } = sliceState(where, PLAN, 'S1');
  const { id } = reserve(directory, {
    ...JOB, role: 'finisher', call: 'revision', tree: 'inputs', paths,
    planDigest: digest,
  });

  settle(directory, id, { ...DONE, ...PROPOSAL });
  writeRecord(join(directory, 'author.json'), {
    id, paths, revision: runGit(['rev-parse', 'HEAD'], cwd), result: sources(cwd, paths).tree,
  });
  const request = { initial: cwd, env, args: { slice: 'S1', plan: PLAN } };
  const found = reviewAuthor(directory, paths, request);

  assert.deepEqual(found, { author: id });
  assert.deepEqual(reviewAuthor(directory, paths, {
    initial: cwd, env, args: { slice: 'S1' },
  }), { author: id });
  reviewAgain(slice, found, APPROVE);
  finishSlice(where, ARGS);
  assert.equal(readRecord(receipt).writer, id);
});

test('prefers the committed slice finisher to an old builder proposal with the same text', (t) => {
  const { cwd, where, writer } = committedSlice(t);
  const { directory, env } = where;
  const paths = ['src/words.ts'];
  const { id } = reserve(directory, { ...JOB, role: 'builder', call: 'old', tree: 'inputs' });

  settle(directory, id, { ...DONE, ...PROPOSAL });
  writeRecord(join(directory, 'author.json'), {
    id, paths, revision: runGit(['rev-parse', 'HEAD'], cwd), result: sources(cwd, paths).tree,
  });
  const request = { initial: cwd, env, args: { slice: 'S1' } };

  assert.deepEqual(reviewAuthor(directory, paths, request), { author: writer });
  assert.deepEqual(reviewAuthor(directory, paths, { initial: cwd, env }), { author: id });
});

test('a finish takes a committed finisher whose landed commits are staged as the author', (t) => {
  const { lab, cwd, where, receipt, writer } = committedSlice(t);
  const { directory, env } = where;
  const found = reviewAuthor(directory, readChange(cwd, env).paths, { initial: cwd, env });

  assert.deepEqual(found, { author: writer });
  reviewAgain({ lab, cwd, where }, found, APPROVE);

  const commit = finishSlice(where, ARGS);

  assert.equal(runGit(['show', `${ commit }:src/words.ts`], cwd), 'export const answer = 42;\n');
  assert.equal(readRecord(receipt).writer, writer);
});

test('a finish asks for an author when the staged content differs from the landed commits',
  (t) => {
    const { lab, cwd, where, receipt } = committedSlice(t);
    const { directory, env } = where;

    writeFileSync(join(cwd, 'src/words.ts'), LATER);
    runGit(['add', 'src/words.ts'], cwd);
    runCheck(directory, CHECK, where);

    const found = reviewAuthor(directory, readChange(cwd, env).paths, { initial: cwd, env });

    assert.deepEqual(found, {});
    reviewAgain({ lab, cwd, where }, found, APPROVE);

    assert.equal(refusal(where), UNOBSERVED);
    assert.equal(existsSync(receipt), false);
  });
