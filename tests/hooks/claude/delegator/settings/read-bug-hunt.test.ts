import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { readBugHunt } from '../../../../../hooks/claude/delegator/settings/read-bug-hunt.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

test('returns off by default when no bug hunt file exists', (t) => {
  const dataDir = makeTempDir(t);

  assert.deepEqual(readBugHunt(dataDir, 's1'), {
    kind: 'value',
    value: 'off',
    source: 'default',
    path: join(dataDir, 'bug-hunt'),
  });
});

test('returns the global bug hunt, trimmed', (t) => {
  const dataDir = makeDataDir(t, 'on\n', undefined);

  assert.deepEqual(readBugHunt(dataDir, 's1'), {
    kind: 'value',
    value: 'on',
    source: 'global',
    path: join(dataDir, 'bug-hunt'),
  });
});

test('returns the session bug hunt over the global bug hunt', (t) => {
  const dataDir = makeDataDir(t, 'on', 'off');

  assert.deepEqual(readBugHunt(dataDir, 's1'), {
    kind: 'value',
    value: 'off',
    source: 'session',
    path: join(dataDir, 'sessions', 's1.bug-hunt'),
  });
});

test('returns invalid with the session path for a word that is neither on nor off', (t) => {
  const dataDir = makeDataDir(t, 'on', 'ON');

  assert.deepEqual(
    readBugHunt(dataDir, 's1'),
    { kind: 'invalid', path: join(dataDir, 'sessions', 's1.bug-hunt') },
  );
});

test('returns invalid with the global path for an empty file', (t) => {
  const dataDir = makeDataDir(t, '\n', undefined);

  assert.deepEqual(
    readBugHunt(dataDir, 's1'),
    { kind: 'invalid', path: join(dataDir, 'bug-hunt') },
  );
});

function makeDataDir(t: TestContext, globalText: string, sessionText: string | undefined): string {
  const dataDir = makeTempDir(t);

  writeFileSync(join(dataDir, 'bug-hunt'), globalText);

  if (sessionText !== undefined) {
    mkdirSync(join(dataDir, 'sessions'));
    writeFileSync(join(dataDir, 'sessions', 's1.bug-hunt'), sessionText);
  }

  return dataDir;
}
