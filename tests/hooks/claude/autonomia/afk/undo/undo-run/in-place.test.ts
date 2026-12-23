import assert from 'node:assert/strict';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  readEndPoint,
  writeEndPoint,
} from '../../../../../../../hooks/claude/autonomia/afk/undo/read-end-point.ts';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../../helpers/run-git.ts';
import {
  backUp, CASELESS, FIRST_UNDO, makeHandover, NESTED_IDENTITY, nestVendor, PRUNED, readSnapshot,
  readText, SECOND_UNDO, undo, workAsTheRun,
} from './make-handover.ts';

test('gives a file the run renamed in letter case alone its name of each state', (t) => {
  const handover = makeHandover(t);
  const root = handover.run.projectRoot;
  const readNames = (): readonly string[] =>
    readdirSync(root).filter((name) => name.toLowerCase() === 'kept.md');

  runGit(['mv', 'kept.md', 'KEPT.md'], root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.deepEqual(readNames(), ['kept.md']);
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.deepEqual(readNames(), ['KEPT.md']);
});

test('gives a folder the run renamed in letter case alone its name of each state', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'guide'));
    writeFileSync(join(root, 'guide', 'page.md'), 'handover\n');
    runGit(['add', 'guide'], root);
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['mv', 'guide', 'aside'], root);
  runGit(['mv', 'aside', 'GUIDE'], root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'guide', 'page.md')), 'handover\n');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.ok(readdirSync(root).includes('GUIDE'));
  assert.deepEqual(readdirSync(join(root, 'GUIDE')), ['page.md']);
});

test('gives back an ignored file that stood in the place of one of another letter case', (t) => {
  const handover = makeHandover(t);
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['mv', 'tracked.md', 'aside.md'], root);
  runGit(['rm', '--quiet', '--cached', 'aside.md'], root);
  renameSync(join(root, 'aside.md'), join(root, 'TRACKED.md'));
  writeFileSync(join(root, 'TRACKED.md'), 'run\n');
  appendFileSync(join(root, '.gitignore'), 'TRACKED.md\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'tracked.md')), 'staged\n');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'TRACKED.md')), 'run\n');
  assert.deepEqual(
    readdirSync(root).filter((name) => name.toLowerCase() === 'tracked.md'), ['TRACKED.md'],
  );
});

test('gives back an ignored file of a folder renamed in letter case alone', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'guide'));
    writeFileSync(join(root, 'guide', 'page.md'), 'handover\n');
    runGit(['add', 'guide'], root);
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '--cached', 'guide/page.md'], root);
  renameSync(join(root, 'guide'), join(root, 'aside'));
  renameSync(join(root, 'aside'), join(root, 'GUIDE'));
  writeFileSync(join(root, 'GUIDE', 'page.md'), 'run\n');
  appendFileSync(join(root, '.gitignore'), 'GUIDE\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'guide', 'page.md')), 'handover\n');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'GUIDE', 'page.md')), 'run\n');
});

test('refuses to delete an ignored folder named as a file but for letter case', CASELESS, (t) => {
  const handover = makeHandover(t, true, (root) => {
    writeFileSync(join(root, 'BUILD'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['rm', '--quiet', 'BUILD'], root);
  mkdirSync(join(root, 'build'));
  writeFileSync(join(root, 'build', 'out.log'), 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(readText(join(root, 'build', 'out.log')), 'run\n');
});

test('refuses to delete a repository named as a file but for letter case', CASELESS, (t) => {
  const handover = makeHandover(t, true, (root) => {
    writeFileSync(join(root, 'VENDOR'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['rm', '--quiet', 'VENDOR'], root);
  nestVendor(root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(existsSync(join(root, 'vendor', '.git')), true);
});

test('refuses to delete an ignored link named as a folder but for letter case', CASELESS, (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'GUIDE'));
    writeFileSync(join(root, 'GUIDE', 'page.md'), 'handover\n');
  });
  const root = handover.run.projectRoot;
  const elsewhere = makeTempDir(t);

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '-r', 'GUIDE'], root);
  symlinkSync(elsewhere, join(root, 'guide'));
  appendFileSync(join(root, '.gitignore'), 'guide\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(readlinkSync(join(root, 'guide')), elsewhere);
});

test('undoes twice a run that renamed a link in letter case alone', (t) => {
  const handover = makeHandover(t, true, (root) => {
    symlinkSync('kept.md', join(root, 'link'));
    runGit(['add', 'link'], root);
  });
  const root = handover.run.projectRoot;

  runGit(['mv', 'link', 'LINK'], root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readlinkSync(join(root, 'LINK')), 'kept.md');
});

test('undoes again when git no longer has the commit the first undo restored', (t) => {
  const handover = makeHandover(t);
  const path = join(handover.run.state.runDirectory, 'refs_end.json');

  workAsTheRun(handover);

  const during = readSnapshot(handover);

  undo(handover, FIRST_UNDO);

  const end = readEndPoint(path);

  assert.ok(end !== undefined);
  writeEndPoint(path, { ...end, restored: PRUNED });

  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.deepEqual(readSnapshot(handover), during);
});

test('leaves out the first copy of a file the run created, then changed', (t) => {
  const handover = makeHandover(t);
  const before = readSnapshot(handover);
  const created = join(realpathSync(handover.run.projectRoot), 'src', 'new.ts');

  workAsTheRun(handover);
  mkdirSync(dirname(created));
  writeFileSync(created, 'version 1\n');
  backUp(handover, created);
  writeFileSync(created, 'version 2\n');

  const outcome = undo(handover, FIRST_UNDO);

  assert.deepEqual(
    [outcome.kind === 'undone' ? outcome.restored : outcome.reason, existsSync(created)],
    [[handover.ignored, handover.outside], false],
  );
  assert.deepEqual(readSnapshot(handover), before);
});

test('puts back a file the handover\'s rules ignore after the run changed the rules', (t) => {
  const handover = makeHandover(t);
  const before = readSnapshot(handover);

  workAsTheRun(handover);
  writeFileSync(join(handover.run.projectRoot, '.gitignore'), 'other\n');

  const outcome = undo(handover, FIRST_UNDO);

  assert.deepEqual(
    [outcome.kind === 'undone' ? outcome.restored : outcome.reason, readSnapshot(handover)],
    [[handover.ignored, handover.outside], before],
  );
});

test('puts back a directory that ignored itself and that the run removed whole', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
  });
  const cache = join(realpathSync(handover.run.projectRoot), '.cache');

  workAsTheRun(handover);
  backUp(handover, join(cache, 'data'));
  backUp(handover, join(cache, '.gitignore'));
  rmSync(cache, { recursive: true });
  undo(handover, FIRST_UNDO);

  assert.deepEqual(
    [readFileSync(join(cache, 'data'), 'utf8'), readFileSync(join(cache, '.gitignore'), 'utf8')],
    ['handover\n', '*\n'],
  );
});

test('leaves out a file the run made and removed under rules git would have seen', (t) => {
  const handover = makeHandover(t);
  const build = join(realpathSync(handover.run.projectRoot), 'build');

  workAsTheRun(handover);
  mkdirSync(build);
  writeFileSync(join(build, '.gitignore'), '*.o\n');
  writeFileSync(join(build, 'a.o'), 'run\n');
  backUp(handover, join(build, '.gitignore'));
  backUp(handover, join(build, 'a.o'));
  rmSync(build, { recursive: true });
  undo(handover, FIRST_UNDO);

  assert.equal(existsSync(build), false);
});

test('refuses to delete an ignored folder that stands where the handover had a file', (t) => {
  const handover = makeHandover(t, true, (root) => {
    writeFileSync(join(root, 'out'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  rmSync(join(root, 'out'));
  mkdirSync(join(root, 'out'));
  writeFileSync(join(root, '.gitignore'), 'out/\n');
  writeFileSync(join(root, 'out', 'notes'), 'the only copy\n');

  const before = readSnapshot(handover);
  const outcome = undo(handover, FIRST_UNDO);

  assert.deepEqual([outcome, readSnapshot(handover)], [{
    kind: 'refused',
    reason: `${ join(root, 'out') } holds files git ignores and stands where the restore puts `
      + 'other files, so the undo would delete it for good; move it away, then type /afk undo '
      + 'again; the undo changed nothing',
  }, before]);
  assert.equal(readFileSync(join(root, 'out', 'notes'), 'utf8'), 'the only copy\n');
});

test('refuses to delete an ignored file that stands where the handover had a folder', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'guide'));
    writeFileSync(join(root, 'guide', 'page.md'), 'handover\n');
  });
  const guide = join(handover.run.projectRoot, 'guide');

  workAsTheRun(handover);
  rmSync(guide, { recursive: true });
  writeFileSync(join(handover.run.projectRoot, '.gitignore'), 'guide\n');
  writeFileSync(guide, 'the only copy\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(readFileSync(guide, 'utf8'), 'the only copy\n');
});

test('refuses to delete an ignored link that stands where the handover had a folder', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'guide'));
    writeFileSync(join(root, 'guide', 'page.md'), 'handover\n');
  });
  const root = handover.run.projectRoot;
  const elsewhere = makeTempDir(t);

  workAsTheRun(handover);
  rmSync(join(root, 'guide'), { recursive: true });
  writeFileSync(join(elsewhere, 'page.md'), 'moved\n');
  symlinkSync(elsewhere, join(root, 'guide'));
  writeFileSync(join(root, '.gitignore'), 'guide\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(readFileSync(join(root, 'guide', 'page.md'), 'utf8'), 'moved\n');
});

test('undoes a run in a project with a nested repository that ignores files of its own', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'vendor', 'node_modules'), { recursive: true });
    writeFileSync(join(root, 'vendor', '.gitignore'), 'node_modules/\n');
    writeFileSync(join(root, 'vendor', 'node_modules', 'x'), 'ignored\n');
    runGit(['init', '--quiet'], join(root, 'vendor'));
    runGit(['add', '.gitignore'], join(root, 'vendor'));
    runGit([...NESTED_IDENTITY, 'commit', '--quiet', '--message', 'nested'], join(root, 'vendor'));
  });
  const ignored = join(handover.run.projectRoot, 'vendor', 'node_modules', 'x');

  workAsTheRun(handover);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readFileSync(ignored, 'utf8'), 'ignored\n');
});

test('undoes, and undoes again, a run that began to ignore a nested repository', (t) => {
  const handover = makeHandover(t, true, nestVendor);
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '--cached', 'vendor'], root);
  appendFileSync(join(root, '.gitignore'), 'vendor/\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readFileSync(join(root, 'vendor', 'lib.c'), 'utf8'), 'nested\n');
});

test('undoes, and undoes again, a run that stopped ignoring a nested repository', (t) => {
  const handover = makeHandover(t, true, (root) => {
    nestVendor(root);
    appendFileSync(join(root, '.gitignore'), 'vendor/\n');
  });
  const root = handover.run.projectRoot;
  const rules = readFileSync(join(root, '.gitignore'), 'utf8');

  writeFileSync(join(root, '.gitignore'), rules.replace('vendor/\n', ''));
  workAsTheRun(handover);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readFileSync(join(root, 'vendor', 'lib.c'), 'utf8'), 'nested\n');
});

test('refuses to delete an ignored link above the place of a nested repository', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'libs'));
    nestVendor(join(root, 'libs'));
  });
  const root = handover.run.projectRoot;
  const elsewhere = makeTempDir(t);

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '--cached', 'libs/vendor'], root);
  rmSync(join(root, 'libs'), { recursive: true });
  symlinkSync(elsewhere, join(root, 'libs'));
  appendFileSync(join(root, '.gitignore'), 'libs\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(readlinkSync(join(root, 'libs')), elsewhere);
});

test('refuses to delete a nested repository that stands where the handover had a file', (t) => {
  const handover = makeHandover(t, true, (root) => {
    writeFileSync(join(root, 'vendor'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  rmSync(join(root, 'vendor'));
  nestVendor(root);
  runGit(['rm', '--quiet', '--cached', 'vendor'], root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(existsSync(join(root, 'vendor', '.git')), true);
});

test('refuses to delete a nested repository the run added in the place of a file', (t) => {
  const handover = makeHandover(t, true, (root) => {
    writeFileSync(join(root, 'vendor'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  rmSync(join(root, 'vendor'));
  nestVendor(root);
  runGit(['add', 'vendor'], root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'refused');
  assert.equal(existsSync(join(root, 'vendor', '.git')), true);
});
