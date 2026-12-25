import assert from 'node:assert/strict';
import {
  appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { isRecord } from '../../../../../hooks/shared/is-record.ts';
import {
  writeRunState,
} from '../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { spawnWithInput } from '../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { makeTempFiles, makeTempRepo } from '../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../helpers/run-git.ts';
import { makeStateDirs } from '../../../../helpers/state/make-state-dirs.ts';
import { getRunState } from '../../shared/afk/helpers/make-afk-run.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..', '..');
const REREAD = join(ROOT, 'hooks/claude/orchestra/reread');
const SUBPROCESS_TIMEOUT_MS = 10000;
const SESSION = 's1';
const OVER = 151;
const AT_LIMIT = 150;
const QUIET = { status: 0, stderr: '', asked: undefined, reason: undefined, notice: undefined };

interface Session {
  readonly start: (more?: Readonly<Record<string, unknown>>) => Run;
  readonly stop: (more?: Readonly<Record<string, unknown>>) => Run;
  readonly dataDir: string;
}

interface Run {
  readonly status: number | null;
  readonly stderr: string;
  // The lines the request names and its text, or undefined when the session
  // may end.
  readonly asked: number | undefined;
  readonly reason: string | undefined;
  // What the person is told.
  readonly notice: string | undefined;
}

test('asks once for a change past the limit', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);

  assert.deepEqual([session.stop().asked, session.stop().asked], [OVER, undefined]);
});

test('lets a session end at the limit', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', AT_LIMIT);

  assert.deepEqual(session.stop(), QUIET);
});

test('gives the steps of the hunt with the count in them', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  const text = readFileSync(join(REREAD, 'stop/reread.md'), 'utf8');

  assert.equal(session.stop().reason, text.replace('{lines}', String(OVER)));
});

test('asks again for the next change and does not count the last one', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  session.stop();
  session.stop();
  write(root, 'src/b.ts', AT_LIMIT);
  const small = session.stop().asked;

  write(root, 'src/c.ts', 1);

  assert.deepEqual([small, session.stop().asked], [undefined, OVER]);
});

test('counts nothing that was changed before the session', (t) => {
  const root = makeRepo(t);

  write(root, 'src/new.ts', OVER);
  write(root, 'README.md', OVER);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', 1);

  assert.equal(session.stop().asked, undefined);
});

test('counts what the session adds to a file that was changed before it', (t) => {
  const root = makeRepo(t);

  write(root, 'src/new.ts', AT_LIMIT);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/new.ts', AT_LIMIT + OVER);

  assert.equal(session.stop().asked, OVER);
});

test('counts the commits the session made', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  commit(root, 'work');

  assert.equal(session.stop().asked, OVER);
});

test('counts no commit that a pull brought in', (t) => {
  const origin = makeRepo(t);
  const root = join(makeTempDir(t), 'clone');

  runGit(['clone', '--quiet', origin, root], origin);
  const session = openSession(t, root);

  session.start();
  write(origin, 'src/a.ts', OVER);
  commitOfOther(origin, 'work of another');
  runGit(['pull', '--quiet', '--ff-only'], root);

  assert.equal(session.stop().asked, undefined);
});

test('counts no lockfile, snapshot, binary file or record of yapus', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'package-lock.json', OVER);
  write(root, 'src/__snapshots__/a.snap', OVER);
  write(root, '.yapus/plans/2026-12/work/plan.md', OVER);
  writeFileSync(join(root, 'image.bin'), Buffer.from('\0\n'.repeat(OVER)));

  assert.equal(session.stop().asked, undefined);
});

test('waits while an agent runs, at every stop', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);
  const running = { background_tasks: [{ id: 'a1', type: 'subagent', status: 'running' }] };

  session.start();
  write(root, 'src/a.ts', OVER);

  assert.deepEqual(
    [session.stop(running).asked, session.stop(running).asked, session.stop().asked],
    [undefined, undefined, OVER],
  );
});

test('waits for a background task that is no agent at one stop', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);
  const server = { id: 'b1', type: 'monitor', status: 'running' };
  const suite = { id: 'b2', type: 'shell', status: 'running' };

  session.start();
  write(root, 'src/a.ts', OVER);

  assert.deepEqual([
    session.stop({ background_tasks: [server] }).asked,
    session.stop({ background_tasks: [server, suite] }).asked,
    session.stop({ background_tasks: [server] }).asked,
  ], [undefined, undefined, OVER]);
});

test('waits for no server again once a change was hunted through', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);
  const beside = { background_tasks: [{ id: 'b1', type: 'shell', status: 'running' }] };

  session.start();
  write(root, 'src/a.ts', OVER);
  session.stop(beside);
  session.stop(beside);
  session.stop({ ...beside, stop_hook_active: true });
  write(root, 'src/b.ts', OVER);

  assert.equal(session.stop(beside).asked, OVER);
});

test('asks for the work that came after a hunt the person broke off', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  session.stop();
  write(root, 'src/b.ts', OVER);

  assert.equal(session.stop().asked, 2 * OVER);
});

test('takes what the hunt itself changed as hunted', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  session.stop();
  write(root, 'src/b.ts', OVER);

  assert.deepEqual(
    [session.stop({ stop_hook_active: true }).asked, session.stop().asked],
    [undefined, undefined],
  );
});

test('asks nothing of a session that gave slices to finishers', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  addLaunch(session.dataDir, SESSION);

  assert.equal(session.stop().asked, undefined);
});

test('asks nothing of a session that gave a slice to Codex, and asks one that asked it', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  addLaunch(session.dataDir, SESSION, ['orchestra:codex', '[deep] codex: a second view']);
  const asked = session.stop();

  write(root, 'src/b.ts', OVER);
  addLaunch(session.dataDir, SESSION, ['orchestra:codex', '[deep] S3 codex: build the parser']);

  assert.deepEqual([asked.asked, session.stop().asked], [OVER, undefined]);
});

test('asks a session when another one launched the finisher', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  addLaunch(session.dataDir, 's2');

  assert.equal(session.stop().asked, OVER);
});

test('asks nothing while orchestra is off for the session', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  mkdirSync(join(session.dataDir, 'sessions', SESSION, 'orchestra'), { recursive: true });
  writeFileSync(join(session.dataDir, 'sessions', SESSION, 'orchestra', 'mode'), 'off\n');

  assert.equal(session.stop().asked, undefined);
});

test('sets the baseline at the first stop when the start set none', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  write(root, 'src/a.ts', OVER);
  const first = session.stop().asked;

  write(root, 'src/b.ts', OVER);

  assert.deepEqual([first, session.stop().asked], [undefined, OVER]);
});

test('keeps the first baseline when the session is compacted', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  session.start({ source: 'compact' });

  assert.equal(session.stop().asked, OVER);
});

test('counts nothing that was changed while the session was closed', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  session.start({ source: 'resume' });

  assert.deepEqual(session.stop(), QUIET);
});

test('says nothing outside git and before the first commit', (t) => {
  const runs = [makeTempDir(t), makeTempRepo(t)].flatMap((root) => {
    const session = openSession(t, root);
    const started = session.start();

    write(root, 'src/a.ts', OVER);

    return [started, session.stop()];
  });

  assert.deepEqual(runs, [QUIET, QUIET, QUIET, QUIET]);
});

test('counts no line of a merge, a rebase or another branch', (t) => {
  const counts = [
    (root: string) => runGit(['merge', '--quiet', '--no-ff', '--no-edit', 'other'], root),
    (root: string) => runGit(['checkout', '--quiet', 'other'], root),
    (root: string) => runGit(['rebase', '--quiet', 'other'], root),
  ].map((bringIn) => {
    const root = makeBranches(t);
    const session = openSession(t, root);

    session.start();
    write(root, 'src/own.ts', 5);
    commit(root, 'own work');
    bringIn(root);

    return session.stop();
  });

  assert.deepEqual(counts, [QUIET, QUIET, QUIET]);
});

test('counts the own commits beside a merge', (t) => {
  const root = makeBranches(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/own.ts', OVER);
  commit(root, 'own work');
  runGit(['merge', '--quiet', '--no-ff', '--no-edit', 'other'], root);

  assert.equal(session.stop().asked, OVER);
});

test('waits while a merge is under way', (t) => {
  const root = makeBranches(t);
  const session = openSession(t, root);

  session.start();
  runGit(['merge', '--quiet', '--no-ff', '--no-commit', 'other'], root);

  assert.deepEqual(session.stop(), QUIET);
});

test('counts the new lines of a file rewritten after it was hunted through uncommitted', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  session.stop();
  session.stop();
  writeFileSync(join(root, 'src/a.ts'), 'another line\n'.repeat(OVER));

  assert.equal(session.stop().asked, OVER);
});

test('does not ask again when the hunted change is committed', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  session.stop();
  session.stop();
  commit(root, 'work');

  assert.deepEqual(session.stop(), QUIET);
});

test('does not ask again when the hunted change is committed and left on its branch', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  runGit(['checkout', '--quiet', '-b', 'work'], root);
  session.start();
  write(root, 'src/a.ts', OVER);
  session.stop();
  session.stop();
  commit(root, 'work');
  runGit(['checkout', '--quiet', '-'], root);

  assert.deepEqual(session.stop(), QUIET);
});

test('counts the lines of a file that was hunted through and then deleted', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  session.stop();
  session.stop();
  commit(root, 'work');
  runGit(['rm', '--quiet', 'src/a.ts'], root);
  commit(root, 'without it');

  assert.equal(session.stop().asked, OVER);
});

test('does not ask again when the hunted change is committed in parts', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', 2 * OVER);
  session.stop();
  session.stop({ stop_hook_active: true });
  write(root, 'src/a.ts', OVER);
  commit(root, 'the first part');
  write(root, 'src/a.ts', 2 * OVER);
  const inPart = session.stop();

  commit(root, 'the second part');

  assert.deepEqual([inPart, session.stop()], [QUIET, QUIET]);
});

test('does not count a commit made before the count that is taken back or made again', (t) => {
  const root = makeRepo(t);

  write(root, 'src/a.ts', OVER);
  commit(root, 'work');
  write(root, 'src/b.ts', OVER);
  commit(root, 'more work');
  const session = openSession(t, root);

  session.start();
  runGit(['reset', '--quiet', 'HEAD~2'], root);
  const open = session.stop();

  commit(root, 'all the work');

  assert.deepEqual([open, session.stop()], [QUIET, QUIET]);
});

test('reads names with spaces and lines that look like those of a diff', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);
  const text = '+++ b/other.ts\n@@ -0,0 +1 @@\nBinary files /dev/null and b/a b.ts differ\n';

  session.start();
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/a b.ts'), text.repeat(OVER));
  commit(root, 'work');

  assert.equal(session.stop().asked, 3 * OVER);
});

test('counts beside a folder that a file took the place of', (t) => {
  const root = makeRepo(t);

  write(root, 'old/a.ts', 1);
  commitOfOther(root, 'earlier work');
  const session = openSession(t, root);

  session.start();
  rmSync(join(root, 'old'), { recursive: true });
  write(root, 'old', 1);
  write(root, 'src/a.ts', OVER);

  assert.equal(session.stop().asked, OVER + 2);
});

test('counts a commit once when it is made again', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', AT_LIMIT);
  commit(root, 'work');
  runGit(['reset', '--quiet', '--soft', 'HEAD~1'], root);
  commit(root, 'the same work');
  const recommitted = session.stop();

  runGit(['commit', '--quiet', '--no-verify', '--amend', '-m', 'a better subject'], root);
  const amended = session.stop();

  runGit(['reset', '--quiet', 'HEAD~1'], root);

  assert.deepEqual([recommitted, amended, session.stop()], [QUIET, QUIET, QUIET]);
});

test('counts an own commit in full when an amend replaced it', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  commit(root, 'work');
  runGit(['commit', '--quiet', '--no-verify', '--amend', '-m', 'a better subject'], root);

  assert.equal(session.stop().asked, OVER);
});

test('counts commits left on another branch', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  runGit(['checkout', '--quiet', '-b', 'work'], root);
  write(root, 'src/a.ts', OVER);
  commit(root, 'work');
  runGit(['checkout', '--quiet', '-'], root);

  assert.equal(session.stop().asked, OVER);
});

test('counts the own line alone in a file a merge changed', (t) => {
  const root = makeBranches(t);
  const session = openSession(t, root);

  session.start();
  runGit(['merge', '--quiet', '--no-ff', '--no-edit', 'other'], root);
  appendFileSync(join(root, 'src/theirs.ts'), 'own line\n');

  assert.deepEqual(session.stop(), QUIET);
});

test('counts what an amend adds to a commit made before the session', (t) => {
  const root = makeRepo(t);

  write(root, 'src/old.ts', OVER);
  commitOfOther(root, 'earlier work');
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  runGit(['add', '--all'], root);
  runGit(['commit', '--quiet', '--no-verify', '--amend', '--no-edit'], root);

  assert.equal(session.stop().asked, OVER);
});

test('counts a commit once when a rebase makes it anew', (t) => {
  const root = makeBranches(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/own.ts', OVER);
  commit(root, 'own work');
  runGit(['rebase', '--quiet', 'other'], root);

  assert.equal(session.stop().asked, OVER);
});

test('counts a commit once when a branch still holds what a rebase made anew', (t) => {
  const root = makeBranches(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/own.ts', AT_LIMIT);
  commit(root, 'own work');
  runGit(['branch', 'as-pushed'], root);
  runGit(['rebase', '--quiet', 'other'], root);

  assert.deepEqual(session.stop(), QUIET);
});

test('counts the own lines alone in a known file a merge changed', (t) => {
  const root = makeBranches(t);
  const session = openSession(t, root);

  writeFileSync(join(root, 'README.md'), 'an open change\n');
  session.start();
  commit(root, 'the open change');
  runGit(['checkout', '--quiet', '-b', 'theirs', 'other'], root);
  write(root, 'README.md', OVER);
  commitOfOther(root, 'their lines');
  runGit(['checkout', '--quiet', 'main'], root);
  runGit(['merge', '--quiet', '--no-edit', '-X', 'theirs', 'theirs'], root);
  appendFileSync(join(root, 'README.md'), 'own line\n');

  assert.deepEqual(session.stop(), QUIET);
});

test('counts no committed line of a file that git stores with other line ends', (t) => {
  const root = makeRepo(t);

  writeFileSync(join(root, '.gitattributes'), '* text eol=crlf\n');
  commitOfOther(root, 'attributes');
  writeFileSync(join(root, 'notes.txt'), 'a line\r\n'.repeat(OVER));
  const session = openSession(t, root);

  session.start();
  commit(root, 'notes');

  assert.deepEqual(session.stop(), QUIET);
});

test('counts no generated file past the bound, open or committed', (t) => {
  const root = makeRepo(t);
  const large = 'a line of data\n'.repeat(80_000);

  writeFileSync(join(root, 'data.json'), 'a line\n');
  commitOfOther(root, 'data');
  const session = openSession(t, root);

  session.start();
  writeFileSync(join(root, 'data.json'), large);
  const open = session.stop();

  commit(root, 'data again');

  assert.deepEqual([open, session.stop()], [QUIET, QUIET]);
});

test('counts no record of yapus in a folder below the root', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'packages/app/.yapus/plans/2026-12/topic/plan.md', OVER);

  assert.deepEqual(session.stop(), QUIET);
});

test('gives the count up where git knows too many changed files', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  writeEmptyFiles(join(root, 'data'), 10_001);

  const failed = session.stop();

  rmSync(join(root, 'data'), { recursive: true });
  write(root, 'src/a.ts', OVER);

  assert.match(failed.stderr, /over 10000 files differ from HEAD/u);
  assert.equal(session.stop().asked, undefined);
});

test('leaves a file out that was too large to read at the start or is now', (t) => {
  const root = makeRepo(t);
  const large = 'x'.repeat(1024 * 1024 + 1);

  writeFileSync(join(root, 'grows.log'), 'a line\n'.repeat(OVER));
  writeFileSync(join(root, 'shrinks.log'), large);
  const session = openSession(t, root);

  session.start();
  writeFileSync(join(root, 'grows.log'), large);
  writeFileSync(join(root, 'shrinks.log'), 'a line\n'.repeat(OVER));

  assert.deepEqual(session.stop(), QUIET);
});

test('keeps the change for the first stop out of plan mode', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  const planning = session.stop({ permission_mode: 'plan' }).asked;

  assert.deepEqual([planning, session.stop({ permission_mode: 'default' }).asked],
    [undefined, OVER]);
});

for (const { title, endedAt } of [
  { title: 'is active', endedAt: undefined },
  { title: 'ended since the count began', endedAt: '2999-01-01T00:00:00.000Z' },
]) {
  test(`leaves a session to its /afk run that ${ title }`, (t) => {
    const root = makeRepo(t);
    const session = openSession(t, root);

    session.start();
    write(root, 'src/a.ts', OVER);
    writeRunState(session.dataDir, SESSION, {
      ...getRunState(root, SESSION, '2026-12-25T10:00:00.000Z'),
      ...endedAt === undefined ? {} : { endedAt, endReason: 'finished' },
    });

    assert.deepEqual(session.stop(), QUIET);
  });
}

test('asks nothing in another work tree than the one it counts in', (t) => {
  const root = makeRepo(t);
  const other = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(other, 'src/a.ts', OVER);

  assert.deepEqual(session.stop({ cwd: other }), QUIET);
});

test('goes on counting in its tree after a hunt that ended in another one', (t) => {
  const root = makeRepo(t);
  const other = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  session.stop();
  session.stop({ cwd: other, stop_hook_active: true });
  write(root, 'src/b.ts', OVER);

  assert.equal(session.stop().asked, 2 * OVER);
});

test('ends quietly when the directory is gone', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();

  assert.deepEqual(session.stop({ cwd: join(root, 'gone') }), QUIET);
});

test('counts the other files when one cannot be read', { skip: process.getuid?.() === 0 }, (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  write(root, 'locked.ts', OVER);
  chmodSync(join(root, 'locked.ts'), 0);
  session.start();
  write(root, 'src/a.ts', OVER);

  assert.equal(session.stop().asked, OVER);
});

test('starts no program that the config of the repository names', (t) => {
  const root = makeRepo(t);
  const markers = makeTempDir(t);
  const mark = (name: string) => `touch ${ join(markers, name) }; false`;

  writeFileSync(join(root, '.gitattributes'), '* diff=marked\n');
  commitOfOther(root, 'attributes');
  runGit(['config', 'core.fsmonitor', mark('fsmonitor')], root);
  runGit(['config', 'diff.external', mark('external')], root);
  runGit(['config', 'diff.marked.textconv', mark('textconv')], root);
  const session = openSession(t, root);

  session.start();
  write(root, 'README.md', OVER);

  assert.deepEqual([session.stop().asked, readdirSync(markers)], [OVER + 1, []]);
});

test('names no file to the person when git is killed', (t) => {
  const root = makeRepo(t);
  const bin = makeTempDir(t);
  const session = openSession(t, root, { PATH: `${ bin }:${ process.env.PATH ?? '' }` });

  session.start();
  write(root, 'src/a.ts', OVER);
  writeFileSync(join(bin, 'git'), '#!/bin/sh\nkill -9 $$\n', { mode: 0o755 });

  assert.match(session.stop().notice ?? '', /reread stop: git rev-parse: killed by SIGKILL; /u);
});

test('starts no program that the config of a submodule names', (t) => {
  const root = makeRepo(t);
  const inner = makeRepo(t);
  const markers = makeTempDir(t);
  const mark = (name: string) => `touch ${ join(markers, name) }; false`;

  runGit(
    ['-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', inner, 'inner'],
    root,
  );
  commitOfOther(root, 'submodule');
  runGit(['config', 'diff.submodule', 'diff'], root);
  runGit(['config', 'core.fsmonitor', mark('fsmonitor')], join(root, 'inner'));
  runGit(['config', 'diff.external', mark('external')], join(root, 'inner'));
  const session = openSession(t, root);

  session.start();
  write(root, 'inner/README.md', OVER);
  runGit(['-c', 'core.fsmonitor=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid',
    'commit', '--quiet', '--no-verify', '--all', '-m', 'work inside'], join(root, 'inner'));
  runGit(['-c', 'core.fsmonitor=false', 'add', 'inner'], root);
  write(root, 'inner/README.md', 1);
  write(root, 'src/a.ts', OVER);
  rmSync(join(markers, 'fsmonitor'), { force: true });

  assert.deepEqual([session.stop().asked, readdirSync(markers)], [OVER, []]);
});

test('fetches no object that a partial clone lacks', (t) => {
  const root = makeRepo(t);
  const marker = join(makeTempDir(t), 'fetched');
  const blob = runGit(['rev-parse', 'HEAD:README.md'], root).trim();
  const session = openSession(t, root);

  session.start();
  runGit(['config', 'core.repositoryFormatVersion', '1'], root);
  runGit(['config', 'extensions.partialClone', 'origin'], root);
  runGit(['config', 'remote.origin.promisor', 'true'], root);
  runGit(['config', 'remote.origin.url', `ext::touch ${ marker }`], root);
  runGit(['config', 'protocol.ext.allow', 'always'], root);
  rmSync(join(root, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), { force: true });
  write(root, 'README.md', OVER);
  session.stop();

  assert.equal(existsSync(marker), false);
});

test('sets a damaged baseline anew', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  mkdirSync(dirname(getBaselinePath(session)), { recursive: true });
  writeFileSync(getBaselinePath(session), 'no record');
  const damaged = session.stop();

  write(root, 'src/a.ts', OVER);

  assert.deepEqual([damaged, session.stop().asked], [QUIET, OVER]);
});

test('gives the count up for the session when git fails', (t) => {
  const root = makeRepo(t);
  const session = openSession(t, root);

  session.start();
  write(root, 'src/a.ts', OVER);
  writeFileSync(join(root, '.git', 'index'), 'no index');
  const failed = session.stop();

  assert.deepEqual([failed.status, failed.asked, session.stop()], [2, undefined, QUIET]);
  assert.match(failed.stderr, /^yapus orchestra reread stop: .*; the session ends with no hunt$/mu);
  assert.match(failed.notice ?? '', /asked for no hunt, so have a large change of it reviewed$/u);
});

function getBaselinePath({ dataDir }: Session): string {
  return join(dataDir, 'sessions', SESSION, 'orchestra', 'reread.json');
}

// A clone on main of a repository where another author has put more lines than
// the limit on main and on a branch, other, that the clone holds too.
function makeBranches(t: TestContext): string {
  const origin = makeRepo(t);
  const root = join(makeTempDir(t), 'clone');

  runGit(['branch', '--move', 'main'], origin);
  runGit(['checkout', '--quiet', '-b', 'other'], origin);
  write(origin, 'src/theirs.ts', OVER);
  commitOfOther(origin, 'work on other');
  runGit(['checkout', '--quiet', 'main'], origin);
  write(origin, 'src/ours.ts', OVER);
  commitOfOther(origin, 'work on main');
  runGit(['clone', '--quiet', origin, root], origin);
  runGit(['config', 'user.name', 'yapus test'], root);
  runGit(['config', 'user.email', 'test@example.invalid'], root);
  runGit(['branch', '--quiet', 'other', 'origin/other'], root);

  return root;
}

function makeRepo(t: TestContext): string {
  const root = makeTempFiles(t, [{ path: 'README.md', text: 'one\n' }]);

  commit(root, 'base');

  return root;
}

function commit(root: string, subject: string): void {
  runGit(['add', '--all'], root);
  runGit(['commit', '--quiet', '--no-verify', '-m', subject], root);
}

// A commit another author made before the session.
function commitOfOther(root: string, subject: string): void {
  runGit(['add', '--all'], root);
  runGit(['-c', 'user.email=other@example.invalid', 'commit', '--quiet', '--no-verify',
    '--date', '2026-01-01T00:00:00Z', '-m', subject], root);
}

// Leaves at path a file of that many lines.
function write(root: string, path: string, lines: number): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), 'a line\n'.repeat(lines));
}

function writeEmptyFiles(directory: string, count: number): void {
  mkdirSync(directory);

  for (let index = 0; index < count; index += 1) {
    writeFileSync(join(directory, String(index)), '');
  }
}

function addLaunch(
  dataDir: string,
  sessionId: string,
  [subject, description] = ['orchestra:finisher', '[deep] S1 build'],
): void {
  const file = join(dataDir, 'global', 'orchestra', 'agents.jsonl');

  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${ JSON.stringify({
    time: '2026-12-25T10:00:00.000Z', hook: 'launch', sessionId, subject,
    allowed: true, reason: '', description,
  }) }\n`);
}

function openSession(t: TestContext, root: string, changed: NodeJS.ProcessEnv = {}): Session {
  const { env, stateDirectory } = makeStateDirs(t, { plugin: 'orchestra', origin: 'inline' });
  const run = (hook: 'start' | 'stop', more: Readonly<Record<string, unknown>> = {}): Run => {
    const { status, stdout, stderr } = spawnWithInput(
      process.execPath,
      [join(REREAD, hook, 'main.ts')],
      {
        encoding: 'utf8',
        env: { ...env, ...changed },
        input: JSON.stringify({ session_id: SESSION, cwd: root, ...more }),
        timeout: SUBPROCESS_TIMEOUT_MS,
      },
    );

    return { status, stderr, ...readAnswer(stdout) };
  };

  return {
    start: (more) => run('start', more),
    stop: (more) => run('stop', more),
    dataDir: stateDirectory,
  };
}

// What a stop wrote, or nothing when the session may end.
function readAnswer(stdout: string): Pick<Run, 'asked' | 'reason' | 'notice'> {
  if (stdout === '') {
    return { asked: undefined, reason: undefined, notice: undefined };
  }

  const answer: unknown = JSON.parse(stdout);

  assert.ok(isRecord(answer));

  if (typeof answer.systemMessage === 'string') {
    return { asked: undefined, reason: undefined, notice: answer.systemMessage };
  }

  assert.ok(answer.decision === 'block' && typeof answer.reason === 'string');

  return {
    asked: Number(/changed (\d+) lines/u.exec(answer.reason)?.[1]),
    reason: answer.reason,
    notice: undefined,
  };
}
