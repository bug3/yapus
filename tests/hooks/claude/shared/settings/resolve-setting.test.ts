import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
      path: join(dataDir, 'sessions', 's1', 'orchestra', 'word'),
    },
  );
});

test('returns the global file when the session has none', (t) => {
  const dataDir = makeDataDir(t, 'global-word', undefined);

  assert.deepEqual(
    resolveSetting(dataDir, 's1', WORD),
    {
      kind: 'value',
      value: 'global-word',
      source: 'global',
      path: join(dataDir, 'global', 'orchestra', 'word'),
    },
  );
});

test('returns the fallback when no file exists', (t) => {
  const dataDir = makeTempDir(t);

  assert.deepEqual(
    resolveSetting(dataDir, 's1', WORD),
    {
      kind: 'value',
      value: 'fallback',
      source: 'default',
      path: join(dataDir, 'global', 'orchestra', 'word'),
    },
  );
});

test('returns invalid with the session path and skips the global file', (t) => {
  const dataDir = makeDataDir(t, 'global-word', ' \n');

  assert.deepEqual(
    resolveSetting(dataDir, 's1', WORD),
    { kind: 'invalid', path: join(dataDir, 'sessions', 's1', 'orchestra', 'word') },
  );
});

test('returns invalid with the global path when the session has none', (t) => {
  const dataDir = makeDataDir(t, ' \n', undefined);

  assert.deepEqual(
    resolveSetting(dataDir, 's1', WORD),
    { kind: 'invalid', path: join(dataDir, 'global', 'orchestra', 'word') },
  );
});

test('gives the session path with an id and the global path without', (t) => {
  const dataDir = makeTempDir(t);

  assert.equal(
    getSettingPath(dataDir, WORD, 's1'),
    join(dataDir, 'sessions', 's1', 'orchestra', 'word'),
  );
  assert.equal(getSettingPath(dataDir, WORD), join(dataDir, 'global', 'orchestra', 'word'));
});

test('puts a session file in the folders of the id and of its plugin', (t) => {
  const dataDir = makeTempDir(t);

  assert.equal(
    getSettingPath(dataDir, STOP, 'a1-b2'),
    join(dataDir, 'sessions', 'a1-b2', 'autonomia', 'afk-stop.json'),
  );
});

function makeDataDir(t: TestContext, globalText: string, sessionText: string | undefined): string {
  const dataDir = makeTempDir(t);

  mkdirSync(join(dataDir, 'global', 'orchestra'), { recursive: true });
  writeFileSync(join(dataDir, 'global', 'orchestra', 'word'), globalText);

  if (sessionText !== undefined) {
    mkdirSync(join(dataDir, 'sessions', 's1', 'orchestra'), { recursive: true });
    writeFileSync(join(dataDir, 'sessions', 's1', 'orchestra', 'word'), sessionText);
  }

  return dataDir;
}

function parseWord(text: string): string | undefined {
  return text === '' ? undefined : text;
}
