import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  NO_STATE_DIRECTORY,
  resolveStateDirectory,
  SET_STATE_DIRECTORY,
} from '../../../../hooks/shared/state/resolve-state-directory.ts';
import { machinePaths } from '../../../helpers/store/machine-paths.ts';

const CONFIG = { CLAUDE_CONFIG_DIR: '/config', HOME: '/home/person' };
const DATA = '/home/person/.claude/plugins/data';

// The state directory of the origin under CONFIG.
function state(origin: string): string {
  return machinePaths({ home: CONFIG.HOME, configDirectory: CONFIG.CLAUDE_CONFIG_DIR, origin })
    .claudeState;
}

test('resolves a marketplace install into the yapus origin of the configuration directory', () => {
  assert.deepEqual(
    resolveStateDirectory(`${ DATA }/orchestra-yapus`, CONFIG),
    { kind: 'resolved', path: state('yapus') },
  );
});

test('resolves a load by plugin directory into the inline origin', () => {
  assert.deepEqual(
    resolveStateDirectory(`${ DATA }/memento-inline`, CONFIG),
    { kind: 'resolved', path: state('inline') },
  );
});

test('resolves under .claude in HOME when CLAUDE_CONFIG_DIR is not set', () => {
  assert.deepEqual(
    resolveStateDirectory(`${ DATA }/autonomia-yapus`, { HOME: '/home/person' }),
    {
      kind: 'resolved',
      path: machinePaths({
        home: '/home/person',
        configDirectory: '/home/person/.claude',
        origin: 'yapus',
      }).claudeState,
    },
  );
});

test('resolves every plugin of one origin into one directory', () => {
  assert.deepEqual(
    [
      resolveStateDirectory('/data/orchestra-yapus', CONFIG),
      resolveStateDirectory('/data/memento-yapus', CONFIG),
      resolveStateDirectory('/data/contextus-yapus', CONFIG),
      resolveStateDirectory('/data/autonomia-yapus', CONFIG),
    ],
    [
      { kind: 'resolved', path: state('yapus') },
      { kind: 'resolved', path: state('yapus') },
      { kind: 'resolved', path: state('yapus') },
      { kind: 'resolved', path: state('yapus') },
    ],
  );
});

test('resolves a data directory written with a trailing slash', () => {
  assert.deepEqual(
    resolveStateDirectory('/data/orchestra-my-market/', CONFIG),
    { kind: 'resolved', path: state('my-market') },
  );
});

test('gives unconfigured for an unset data directory', () => {
  assert.deepEqual(resolveStateDirectory(undefined, CONFIG), { kind: 'unconfigured' });
});

test('gives unconfigured for an empty data directory', () => {
  assert.deepEqual(resolveStateDirectory('', CONFIG), { kind: 'unconfigured' });
});

test('gives unconfigured when neither CLAUDE_CONFIG_DIR nor HOME is set', () => {
  assert.deepEqual(
    resolveStateDirectory(`${ DATA }/orchestra-yapus`, {}),
    { kind: 'unconfigured' },
  );
});

test('gives unconfigured when HOME is not set', () => {
  assert.deepEqual(
    resolveStateDirectory(`${ DATA }/orchestra-yapus`, { CLAUDE_CONFIG_DIR: '/config' }),
    { kind: 'unconfigured' },
  );
});

test('names HOME in why there is no state directory and in what to do then', () => {
  assert.deepEqual([NO_STATE_DIRECTORY, SET_STATE_DIRECTORY], [
    'no state directory: CLAUDE_PLUGIN_DATA or HOME is not set',
    'set HOME, or reinstall the plugin',
  ]);
});

test('gives invalid for a relative HOME', () => {
  assert.deepEqual(
    resolveStateDirectory(`${ DATA }/orchestra-yapus`, { ...CONFIG, HOME: 'home' }),
    { kind: 'invalid', detail: 'HOME home is not an absolute path; set HOME to an absolute path' },
  );
});

test('gives invalid for a relative configuration directory', () => {
  assert.deepEqual(
    resolveStateDirectory(`${ DATA }/orchestra-yapus`, { CLAUDE_CONFIG_DIR: 'config' }),
    {
      kind: 'invalid',
      detail: 'the configuration directory config is not an absolute path; set '
        + 'CLAUDE_CONFIG_DIR, or HOME when it is unset, to an absolute path',
    },
  );
});

test('gives invalid for a relative data directory', () => {
  assert.deepEqual(
    resolveStateDirectory('data/orchestra-yapus', CONFIG),
    {
      kind: 'invalid',
      detail: 'the plugin data directory data/orchestra-yapus is not an absolute path; give '
        + 'the one Claude Code sets in CLAUDE_PLUGIN_DATA',
    },
  );
});

test('gives invalid for a data directory of a test, which no plugin names', () => {
  assert.deepEqual(
    resolveStateDirectory('/tmp/yapus-AbC123', CONFIG),
    {
      kind: 'invalid',
      detail: 'the plugin data directory /tmp/yapus-AbC123 is not named <plugin>-<origin> for '
        + 'one of orchestra, memento, contextus or autonomia; give the one Claude '
        + 'Code sets in CLAUDE_PLUGIN_DATA',
    },
  );
});

test('gives invalid for the data directory of ordo, which keeps no shared state', () => {
  assert.equal(resolveStateDirectory('/data/ordo-yapus', CONFIG).kind, 'invalid');
});

test('resolves an origin with capitals and an underscore, as Claude Code keeps them', () => {
  assert.deepEqual(
    resolveStateDirectory('/data/orchestra-Yapus_Dev', CONFIG),
    { kind: 'resolved', path: state('Yapus_Dev') },
  );
});

test('resolves an origin with a capital letter', () => {
  assert.deepEqual(
    resolveStateDirectory('/data/memento-Yapus', CONFIG),
    { kind: 'resolved', path: state('Yapus') },
  );
});

test('resolves an origin with an underscore', () => {
  assert.deepEqual(
    resolveStateDirectory('/data/autonomia-yapus_dev', CONFIG),
    { kind: 'resolved', path: state('yapus_dev') },
  );
});

test('gives invalid for a plugin name and a hyphen with no origin', () => {
  assert.equal(resolveStateDirectory('/data/orchestra-', CONFIG).kind, 'invalid');
});

test('gives invalid for a lowercase yapus-* directory of a test', () => {
  assert.equal(resolveStateDirectory('/tmp/yapus-abc', CONFIG).kind, 'invalid');
});

test('gives invalid for an origin that starts with a hyphen', () => {
  assert.equal(resolveStateDirectory('/data/memento--yapus', CONFIG).kind, 'invalid');
});

test('gives invalid for a plugin name with no origin', () => {
  assert.equal(resolveStateDirectory('/data/memento', CONFIG).kind, 'invalid');
});
