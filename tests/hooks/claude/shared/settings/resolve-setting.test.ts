import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  getSettingPath,
  type Leaf,
  resolveSetting,
  type Setting,
} from '../../../../../hooks/shared/settings/resolve-setting.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';

const WORD: Setting<string> = {
  plugin: 'orchestra',
  name: 'word',
  parse: parseWord,
  fallback: 'fallback',
};
const STOP: Leaf = { plugin: 'autonomia', name: 'afk-stop.json' };

test('returns the session file over the global file', (t) => {
  const dataDir = makeDataDir(t, 'global-word', 'session-word');

  assert.deepEqual(
    resolveSetting(dataDir, 's1', WORD),
    {
      kind: 'value',
      value: 'session-word',
      source: 'session',
      path: join(dataDir, 'sessions', 's1_word'),
    },
  );
});

test('returns the global file when the session has none', (t) => {
  const dataDir = makeDataDir(t, 'global-word', undefined);

  assert.deepEqual(
    resolveSetting(dataDir, 's1', WORD),
    { kind: 'value', value: 'global-word', source: 'global', path: join(dataDir, 'word') },
  );
});

test('returns the fallback when no file exists', (t) => {
  const dataDir = makeTempDir(t);

  assert.deepEqual(
    resolveSetting(dataDir, 's1', WORD),
    { kind: 'value', value: 'fallback', source: 'default', path: join(dataDir, 'word') },
  );
});

test('returns invalid with the session path and skips the global file', (t) => {
  const dataDir = makeDataDir(t, 'global-word', ' \n');

  assert.deepEqual(
    resolveSetting(dataDir, 's1', WORD),
    { kind: 'invalid', path: join(dataDir, 'sessions', 's1_word') },
  );
});

test('returns invalid with the global path when the session has none', (t) => {
  const dataDir = makeDataDir(t, ' \n', undefined);

  assert.deepEqual(
    resolveSetting(dataDir, 's1', WORD),
    { kind: 'invalid', path: join(dataDir, 'word') },
  );
});

test('gives the session path with an id and the global path without', (t) => {
  const dataDir = makeTempDir(t);

  assert.equal(getSettingPath(dataDir, WORD, 's1'), join(dataDir, 'sessions', 's1_word'));
  assert.equal(getSettingPath(dataDir, WORD), join(dataDir, 'word'));
});

test('names a session file by the id, an underscore and the name', (t) => {
  const dataDir = makeTempDir(t);

  assert.equal(
    basename(getSettingPath(dataDir, STOP, 'a1-b2')),
    'a1-b2_afk-stop.json',
  );
});

function makeDataDir(t: TestContext, globalText: string, sessionText: string | undefined): string {
  const dataDir = makeTempDir(t);

  writeFileSync(join(dataDir, 'word'), globalText);

  if (sessionText !== undefined) {
    mkdirSync(join(dataDir, 'sessions'));
    writeFileSync(join(dataDir, 'sessions', 's1_word'), sessionText);
  }

  return dataDir;
}

function parseWord(text: string): string | undefined {
  return text === '' ? undefined : text;
}
