import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { getMessages } from '../../../../hooks/git/subject/get-messages.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { programCatalogs } from './program-catalogs.ts';

test('returns no message for a valid subject', async (t) => {
  const messagePath = writeMessage(t, 'feat(hooks): add a check\n\nThe body.\n');

  assert.deepEqual(
    await getMessages({ messagePath, isEditorUsed: false, catalogPaths: programCatalogs }),
    [],
  );
});

test('returns no message for the revert type of the program catalog', async (t) => {
  const messagePath = writeMessage(t, 'revert(hooks): drop a check\n');

  assert.deepEqual(
    await getMessages({ messagePath, isEditorUsed: false, catalogPaths: programCatalogs }),
    [],
  );
});

test('names every unknown part of the subject', async (t) => {
  const messagePath = writeMessage(t, 'feet(hooks): added a check\n');

  const messages = await getMessages({
    messagePath, isEditorUsed: false, catalogPaths: programCatalogs,
  });
  const [type = '', verb = ''] = messages;

  assert.equal(messages.length, 2);
  assert.ok(type.startsWith('yapus subject: type "feet" is not listed; use one of: chore, '));
  assert.ok(type.endsWith(`, test (${ programCatalogs.types })`));
  assert.ok(verb.startsWith('yapus subject: verb "added" is not listed; use one of: accept, '));
  assert.ok(verb.endsWith(`, write (${ programCatalogs.verbs })`));
});

test('judges the subject left after the comments of an editor message', async (t) => {
  const messagePath = writeMessage(t, '# a comment\nfeat(hooks): add a check\n');

  assert.deepEqual(
    await getMessages({ messagePath, isEditorUsed: true, catalogPaths: programCatalogs }),
    [],
  );
});

test('passes any scope of the word form when there is no scope catalog', async (t) => {
  const messagePath = writeMessage(t, 'feat(any-scope-2): add a check\n');
  const catalogPaths = { ...programCatalogs, scopes: undefined };

  assert.deepEqual(await getMessages({ messagePath, isEditorUsed: false, catalogPaths }), []);
});

test('still judges the form of a scope when there is no scope catalog', async (t) => {
  const messagePath = writeMessage(t, 'feat(Any): add a check\n');
  const catalogPaths = { ...programCatalogs, scopes: undefined };

  assert.deepEqual(await getMessages({ messagePath, isEditorUsed: false, catalogPaths }), [
    'yapus subject: "feat(Any): add a check" is not in the form "type(scope): verb ...", such as "feat(hooks): add a check"; rewrite the subject',
  ]);
});

test('reports a message whose second line is not blank', async (t) => {
  const messagePath = writeMessage(t, 'feat(hooks): add a check\nThe body.\n');

  assert.deepEqual(
    await getMessages({ messagePath, isEditorUsed: false, catalogPaths: programCatalogs }),
    [
      'yapus subject: the line after the subject is not blank; leave it empty before the body',
    ],
  );
});

test('reports a message file that cannot be read', async (t) => {
  const messagePath = join(makeTempDir(t), 'missing');

  assert.deepEqual(
    await getMessages({ messagePath, isEditorUsed: false, catalogPaths: programCatalogs }),
    [
      `yapus subject: cannot read the message file ${ messagePath }; the commit is blocked, retry it`,
    ],
  );
});

test('reports every catalog that cannot be read', async (t) => {
  const messagePath = writeMessage(t, 'feat(hooks): add a check\n');
  const directory = makeTempDir(t);
  const catalogPaths = {
    types: join(directory, 'types.json'),
    scopes: join(directory, 'scopes.json'),
    verbs: join(directory, 'verbs.json'),
  };

  assert.deepEqual(await getMessages({ messagePath, isEditorUsed: false, catalogPaths }), [
    `yapus subject: ${ directory }/types.json cannot be read; blocked until the catalog is fixed`,
    `yapus subject: ${ directory }/scopes.json cannot be read; blocked until the catalog is fixed`,
    `yapus subject: ${ directory }/verbs.json cannot be read; blocked until the catalog is fixed`,
  ]);
});

function writeMessage(t: TestContext, messageText: string): string {
  const messagePath = join(makeTempDir(t), 'COMMIT_EDITMSG');

  writeFileSync(messagePath, messageText);

  return messagePath;
}
