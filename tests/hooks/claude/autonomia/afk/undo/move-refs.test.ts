import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getGit } from '../../../../../../hooks/claude/autonomia/afk/undo/get-git.ts';
import {
  deleteRefs,
  moveRefs,
} from '../../../../../../hooks/claude/autonomia/afk/undo/move-refs.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const FROM = 'refs/yapus/afk/run/next';
const TO = 'refs/yapus/afk/run/end';
const ASIDE = 'refs/yapus/afk/run/previous-end';
const MOVE = { from: FROM, to: TO, aside: ASIDE };

test('moves every ref under from/ to to/, replacing what to/ held', (t) => {
  const root = makeAfkRun(t).projectRoot;
  const first = read(root, ['rev-parse', 'HEAD']);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'second'], root);

  const second = read(root, ['rev-parse', 'HEAD']);

  runGit(['update-ref', `${ TO }/index`, first], root);
  runGit(['update-ref', `${ TO }/heads/gone`, first], root);
  runGit(['update-ref', `${ FROM }/index`, second], root);
  runGit(['update-ref', `${ FROM }/heads/main`, second], root);
  moveRefs(getGit(root), MOVE);

  assert.deepEqual(
    read(root, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/yapus/']).split('\n'),
    [`${ TO }/heads/main ${ second }`, `${ TO }/index ${ second }`],
  );
});

test('moves a ref whose name is a directory of one it replaces', (t) => {
  const root = makeAfkRun(t).projectRoot;
  const head = read(root, ['rev-parse', 'HEAD']);

  runGit(['update-ref', `${ TO }/tags/release/v2`, head], root);
  runGit(['update-ref', `${ FROM }/tags/release`, head], root);
  moveRefs(getGit(root), MOVE);

  assert.equal(
    read(root, ['for-each-ref', '--format=%(refname)', 'refs/yapus/']),
    `${ TO }/tags/release`,
  );
});

test('finishes a move that stopped after it put the refs of to/ aside', (t) => {
  const root = makeAfkRun(t).projectRoot;
  const head = read(root, ['rev-parse', 'HEAD']);

  runGit(['update-ref', `${ ASIDE }/tags/release/v2`, head], root);
  runGit(['update-ref', `${ FROM }/tags/release`, head], root);
  moveRefs(getGit(root), MOVE);

  assert.equal(
    read(root, ['for-each-ref', '--format=%(refname)', 'refs/yapus/']),
    `${ TO }/tags/release`,
  );
});

test('changes nothing when neither holds a ref', (t) => {
  const root = makeAfkRun(t).projectRoot;

  moveRefs(getGit(root), MOVE);

  assert.equal(read(root, ['for-each-ref', 'refs/yapus/']), '');
});

test('deletes every ref under the prefix and no other', (t) => {
  const root = makeAfkRun(t).projectRoot;

  runGit(['update-ref', `${ FROM }/index`, 'HEAD'], root);
  runGit(['update-ref', `${ FROM }/heads/main`, 'HEAD'], root);
  runGit(['update-ref', `${ TO }/index`, 'HEAD'], root);
  deleteRefs(getGit(root), FROM);

  assert.equal(
    read(root, ['for-each-ref', '--format=%(refname)', 'refs/yapus/']),
    `${ TO }/index`,
  );
});

function read(root: string, args: readonly string[]): string {
  return runGit(args, root).trim();
}
