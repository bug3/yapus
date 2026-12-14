import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import {
  getRunStateDirectory,
} from '../../../../../../hooks/claude/autonomia/afk/state/get-run-state-directory.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

const PLUGIN = { plugin: 'autonomia', origin: 'inline' } as const;

test('resolves the state directory from the environment with no marker', (t) => {
  const { pluginDataDir, stateDirectory, env } = makeStateDirs(t, PLUGIN);

  assert.deepEqual(
    getRunStateDirectory(pluginDataDir, env),
    { kind: 'resolved', path: stateDirectory },
  );
});

test('resolves unconfigured with no plugin data directory', (t) => {
  assert.deepEqual(
    getRunStateDirectory(undefined, makeStateDirs(t, PLUGIN).env),
    { kind: 'unconfigured' },
  );
});

test('takes the directory the marker names whatever the environment says', (t) => {
  const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);
  const named = makeTempDir(t);

  writeFileSync(join(pluginDataDir, 'afk-active'), `${ named }\n`);

  assert.deepEqual(
    getRunStateDirectory(pluginDataDir, { ...env, CLAUDE_CONFIG_DIR: 'relative' }),
    { kind: 'resolved', path: named },
  );
});

test('is invalid with a relative plugin data directory whatever the marker names', (t) => {
  const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);
  const relativeDir = relative(process.cwd(), pluginDataDir);

  writeFileSync(join(pluginDataDir, 'afk-active'), `${ makeTempDir(t) }\n`);

  assert.deepEqual(getRunStateDirectory(relativeDir, env), {
    kind: 'invalid',
    detail: `the plugin data directory ${ relativeDir } is not an absolute path; give the one `
      + 'Claude Code sets in CLAUDE_PLUGIN_DATA',
  });
});

for (const [name, text] of [
  ['is empty', ''],
  ['names a relative directory', 'state\n'],
  ['names two lines', '/a\n/b\n'],
] as const) {
  test(`is invalid when the marker ${ name }`, (t) => {
    const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);
    const marker = join(pluginDataDir, 'afk-active');

    writeFileSync(marker, text);

    assert.deepEqual(getRunStateDirectory(pluginDataDir, env), {
      kind: 'invalid',
      detail: `${ marker } names no absolute state directory; fix it, or remove ${ marker } `
        + 'when no /afk run is active on this machine',
    });
  });
}

test('is invalid when the marker names a missing directory', (t) => {
  const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);
  const marker = join(pluginDataDir, 'afk-active');
  const missing = join(makeTempDir(t), 'missing');

  writeFileSync(marker, `${ missing }\n`);

  assert.deepEqual(getRunStateDirectory(pluginDataDir, env), {
    kind: 'invalid',
    detail: `${ marker } names ${ missing }, which is not a readable directory; fix it, or `
      + `remove ${ marker } when no /afk run is active on this machine`,
  });
});

test('is invalid when the marker names a file', (t) => {
  const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);
  const file = join(makeTempDir(t), 'file');

  writeFileSync(file, '');
  writeFileSync(join(pluginDataDir, 'afk-active'), `${ file }\n`);

  assert.equal(getRunStateDirectory(pluginDataDir, env).kind, 'invalid');
});

test('is invalid naming the cause when the marker cannot be read', (t) => {
  const { pluginDataDir, env } = makeStateDirs(t, PLUGIN);
  const marker = join(pluginDataDir, 'afk-active');

  mkdirSync(marker);

  const state = getRunStateDirectory(pluginDataDir, env);

  assert.ok(state.kind === 'invalid');
  assert.match(state.detail, /^cannot read \/.+\/afk-active: EISDIR: /u);
});
