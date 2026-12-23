import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { makeTempDir } from '../../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../../helpers/run-git.ts';
import {
  backUp, FIRST_UNDO, makeHandover, NESTED_IDENTITY, readText, SECOND_UNDO, undo, workAsTheRun,
} from './make-handover.ts';

test('removes at a second undo a file the run deleted from a folder that ignores itself', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'htmlcov'));
    writeFileSync(join(root, 'htmlcov', 'old.html'), 'handover\n');
    runGit(['add', 'htmlcov'], root);
  });
  const root = handover.run.projectRoot;
  const old = join(root, 'htmlcov', 'old.html');

  workAsTheRun(handover);
  runGit(['rm', '--quiet', 'htmlcov/old.html'], root);
  mkdirSync(join(root, 'htmlcov'), { recursive: true });
  writeFileSync(join(root, 'htmlcov', '.gitignore'), '*\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readFileSync(old, 'utf8'), 'handover\n');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(existsSync(old), false);
});

test('removes at a second undo a deleted file that an inner ignore file had shown', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'pkg', 'sub'), { recursive: true });
    writeFileSync(join(root, 'pkg', '.gitignore'), '.gitignore\ndata\n');
    writeFileSync(join(root, 'pkg', 'sub', '.gitignore'), '!data\n');
    writeFileSync(join(root, 'pkg', 'sub', 'data'), 'handover\n');
  });
  const root = handover.run.projectRoot;
  const data = join(root, 'pkg', 'sub', 'data');

  workAsTheRun(handover);
  runGit(['rm', '--quiet', 'pkg/sub/data'], root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(data), 'handover\n');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(existsSync(data), false);
});

test('writes nothing through a .gitignore the handover held as a link to nowhere', (t) => {
  const rules = join(makeTempDir(t), 'rules');
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    symlinkSync(rules, join(root, '.cache', '.gitignore'));
  });
  const root = handover.run.projectRoot;
  const data = join(realpathSync(root), '.cache', 'data');

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '.cache/.gitignore'], root);
  mkdirSync(join(root, '.cache'), { recursive: true });
  writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
  writeFileSync(data, 'run\n');
  backUp(handover, data);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(existsSync(rules), false);
  assert.equal(readlinkSync(join(root, '.cache', '.gitignore')), rules);
});

test('gives back at a second undo a folder whose rules the run made to ignore it', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', '.gitignore'), '*.log\n');
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
  });
  const root = handover.run.projectRoot;
  const rules = join(root, '.cache', '.gitignore');
  const data = join(root, '.cache', 'data');

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '-r', '--cached', '.cache'], root);
  writeFileSync(rules, '*\n');
  writeFileSync(data, 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.deepEqual([rules, data].map(readText), ['*.log\n', 'handover\n']);
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.deepEqual([rules, data].map(readText), ['*\n', 'run\n']);
});

test('puts back a folder that ignored itself until the run changed its rules', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
  });
  const root = handover.run.projectRoot;
  const rules = join(realpathSync(root), '.cache', '.gitignore');
  const data = join(realpathSync(root), '.cache', 'data');

  workAsTheRun(handover);
  backUp(handover, rules);
  writeFileSync(rules, '*.log\n');
  backUp(handover, data);
  writeFileSync(data, 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.deepEqual([rules, data].map(readText), ['*\n', 'handover\n']);
});

test('undoes a run that put a folder with rules in the place of a file of rules', (t) => {
  const handover = makeHandover(t);
  const root = handover.run.projectRoot;
  const rules = join(root, '.gitignore');

  rmSync(rules);
  mkdirSync(rules);
  writeFileSync(join(rules, '.gitignore'), 'x\n');
  writeFileSync(join(root, 'kept.md'), 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.deepEqual([readText(rules), readText(join(root, 'kept.md'))], ['*.log\n', 'handover\n']);
});

test('leaves a file the run never touched in a folder whose rules the run deleted', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
    writeFileSync(join(root, '.cache', 'model.bin'), 'handover\n');
  });
  const root = realpathSync(handover.run.projectRoot);
  const rules = join(root, '.cache', '.gitignore');

  workAsTheRun(handover);
  backUp(handover, rules);
  rmSync(rules);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(rules), '*\n');
  assert.equal(readText(join(root, '.cache', 'model.bin')), 'handover\n');
});

test('leaves an ignored file of the handover that the run added by force', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  runGit(['add', '--force', '.cache'], root);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(join(root, '.cache', '.gitignore')), '*\n');
  assert.equal(readText(join(root, '.cache', 'data')), 'handover\n');
});

test('puts back a file that only an ignore file an outer one ignores had kept from git', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'pkg', 'sub'), { recursive: true });
    writeFileSync(join(root, 'pkg', '.gitignore'), '.gitignore\n');
    writeFileSync(join(root, 'pkg', 'sub', '.gitignore'), 'data\n');
    writeFileSync(join(root, 'pkg', 'sub', 'data'), 'handover\n');
  });
  const root = realpathSync(handover.run.projectRoot);
  const rules = join(root, 'pkg', 'sub', '.gitignore');
  const data = join(root, 'pkg', 'sub', 'data');

  workAsTheRun(handover);
  backUp(handover, rules);
  writeFileSync(rules, '*.log\n');
  backUp(handover, data);
  writeFileSync(data, 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.deepEqual([rules, data].map(readText), ['data\n', 'handover\n']);
});

test('leaves an ignored file that an ignore file the run made would show', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'data'));
    writeFileSync(join(root, 'data', 'model.log'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  writeFileSync(join(root, 'data', '.gitignore'), '*\n!model.log\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'data', 'model.log')), 'handover\n');
});

test('leaves a file that a new ignore file shows below the one that had hidden it', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'pkg', 'sub'), { recursive: true });
    writeFileSync(join(root, 'pkg', '.gitignore'), '.gitignore\ndata\n');
    writeFileSync(join(root, 'pkg', 'sub', 'data'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  writeFileSync(join(root, 'pkg', 'sub', '.gitignore'), '!data\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'pkg', 'sub', 'data')), 'handover\n');
});

test('leaves a file whose ignore file a new one above it shows', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'pkg', 'lib', 'sub'), { recursive: true });
    writeFileSync(join(root, 'pkg', '.gitignore'), '.gitignore\n');
    writeFileSync(join(root, 'pkg', 'lib', 'sub', '.gitignore'), 'data\n');
    writeFileSync(join(root, 'pkg', 'lib', 'sub', 'data'), 'handover\n');
  });
  const root = realpathSync(handover.run.projectRoot);
  const rules = join(root, 'pkg', 'lib', 'sub', '.gitignore');

  workAsTheRun(handover);
  writeFileSync(join(root, 'pkg', 'lib', '.gitignore'), '!sub/.gitignore\n');
  backUp(handover, rules);
  writeFileSync(rules, '*.log\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readText(rules), 'data\n');
  assert.equal(readText(join(root, 'pkg', 'lib', 'sub', 'data')), 'handover\n');
});

test('leaves at a second undo an ignored file added by force after the first', (t) => {
  const handover = makeHandover(t);
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  writeFileSync(join(root, 'env.log'), 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  runGit(['add', '--force', 'env.log'], root);
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'env.log')), 'run\n');
});

test('leaves at a second undo a file only its own folder ignores, added after the first', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  runGit(['add', '--force', '.cache/data'], root);
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readText(join(root, '.cache', 'data')), 'handover\n');
});

test('leaves at a second undo an ignored file the run made where the index held one', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
    runGit(['add', '.cache/data'], root);
    rmSync(join(root, '.cache', 'data'));
  });
  const root = handover.run.projectRoot;

  workAsTheRun(handover);
  mkdirSync(join(root, '.cache'), { recursive: true });
  writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
  writeFileSync(join(root, '.cache', 'data'), 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readText(join(root, '.cache', 'data')), 'run\n');
});

test('keeps through two undos an ignored file whose folder showed it until the run', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'data'));
    writeFileSync(join(root, 'data', '.gitignore'), '*\n!model.log\n');
    writeFileSync(join(root, 'data', 'model.log'), 'handover\n');
  });
  const root = realpathSync(handover.run.projectRoot);
  const rules = join(root, 'data', '.gitignore');

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '-r', '--cached', 'data'], root);
  backUp(handover, rules);
  rmSync(rules);

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readText(join(root, 'data', 'model.log')), 'handover\n');
});

test('keeps at a second undo a file of a folder that began to ignore itself', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
    runGit(['add', '.cache/data'], root);
  });
  const root = handover.run.projectRoot;
  const data = join(root, '.cache', 'data');

  workAsTheRun(handover);
  runGit(['rm', '--quiet', '--cached', '.cache/data'], root);
  writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
  writeFileSync(data, 'run\n');

  assert.equal(undo(handover, FIRST_UNDO).kind, 'undone');
  assert.equal(readFileSync(data, 'utf8'), 'handover\n');
  assert.equal(undo(handover, SECOND_UNDO).kind, 'undone');
  assert.equal(readFileSync(data, 'utf8'), 'run\n');
});

test('undoes, and undoes again, a run that put a file in the place of a directory', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, 'guide'));
    writeFileSync(join(root, 'guide', 'page.md'), 'handover\n');
  });
  const guide = join(handover.run.projectRoot, 'guide');

  workAsTheRun(handover);
  rmSync(guide, { recursive: true });
  writeFileSync(guide, 'run\n');
  undo(handover, FIRST_UNDO);

  const first = readFileSync(join(guide, 'page.md'), 'utf8');

  undo(handover, SECOND_UNDO);

  assert.deepEqual([first, readFileSync(guide, 'utf8')], ['handover\n', 'run\n']);
});

test('gives back at a second undo a file git ignores since the handover', (t) => {
  const handover = makeHandover(t, true, (root) => {
    writeFileSync(join(root, 'settings.txt'), 'handover\n');
    runGit(['add', 'settings.txt'], root);
    runGit(['commit', '-q', '-m', 'settings'], root);
  });
  const root = handover.run.projectRoot;
  const settings = join(root, 'settings.txt');

  workAsTheRun(handover);
  runGit(['rm', '-q', '--cached', 'settings.txt'], root);
  writeFileSync(join(root, '.gitignore'), 'settings.txt\n');
  writeFileSync(settings, 'the person\'s only copy\n');
  undo(handover, FIRST_UNDO);

  const first = readFileSync(settings, 'utf8');

  undo(handover, SECOND_UNDO);

  assert.deepEqual(
    [first, readFileSync(settings, 'utf8')],
    ['handover\n', 'the person\'s only copy\n'],
  );
});

test('puts back a file in a directory that ignores itself, as the restore leaves it', (t) => {
  const handover = makeHandover(t, true, (root) => {
    mkdirSync(join(root, '.cache'));
    writeFileSync(join(root, '.cache', '.gitignore'), '*\n');
    writeFileSync(join(root, '.cache', 'data'), 'handover\n');
  });
  const cached = join(realpathSync(handover.run.projectRoot), '.cache', 'data');

  workAsTheRun(handover);
  backUp(handover, cached);
  writeFileSync(cached, 'run\n');
  undo(handover, FIRST_UNDO);

  assert.equal(readFileSync(cached, 'utf8'), 'handover\n');
});

test('puts back the first copy of a file the run created when its own rule ignores it', (t) => {
  const handover = makeHandover(t);
  const created = join(realpathSync(handover.run.projectRoot), 'notes.tmp');

  workAsTheRun(handover);
  writeFileSync(created, 'version 1\n');
  backUp(handover, created);
  writeFileSync(created, 'version 2\n');
  writeFileSync(join(handover.run.projectRoot, '.gitignore'), '*.log\n*.tmp\n');
  undo(handover, FIRST_UNDO);

  assert.equal(readFileSync(created, 'utf8'), 'version 1\n');
});

test('leaves out the first copy of a file the run created and added, though ignored', (t) => {
  const handover = makeHandover(t);
  const created = join(realpathSync(handover.run.projectRoot), 'notes.tmp');

  workAsTheRun(handover);
  writeFileSync(created, 'version 1\n');
  backUp(handover, created);
  writeFileSync(created, 'version 2\n');
  writeFileSync(join(handover.run.projectRoot, '.gitignore'), '*.log\n*.tmp\n');
  runGit(['add', '--force', 'notes.tmp'], handover.run.projectRoot);
  undo(handover, FIRST_UNDO);

  assert.equal(existsSync(created), false);
});

test('puts back the first copy of a file in a repository the run nested', (t) => {
  const handover = makeHandover(t);
  const created = join(realpathSync(handover.run.projectRoot), 'lib', 'x.c');

  workAsTheRun(handover);
  mkdirSync(dirname(created));
  runGit(['init', '--quiet'], dirname(created));
  runGit(
    [...NESTED_IDENTITY, 'commit', '--quiet', '--allow-empty', '--message', 'nested'],
    dirname(created),
  );
  writeFileSync(created, 'version 1\n');
  backUp(handover, created);
  writeFileSync(created, 'version 2\n');
  undo(handover, FIRST_UNDO);

  assert.equal(readFileSync(created, 'utf8'), 'version 1\n');
});
