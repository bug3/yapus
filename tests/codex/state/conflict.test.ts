import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { appendDecisionRow } from '../../../hooks/shared/decisions/append-decision-row.ts';
import { decisionSource } from '../../../hooks/shared/history/decision-source.ts';
import { preview } from '../../../hooks/shared/history/activate.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';

test('requires the origin to resolve colliding old row numbers', (t) => {
  const home = makeTempDir(t);
  const archives = ['inline', 'yapus'].map((origin) => {
    const root = join(home, origin);

    appendDecisionRow(join(root, 'decisions'), {
      kind: 'typed', question: 'name', choice: origin, project: home, session: 'account',
      quote: origin, quoteTime: '2026-12-01T00:00:00Z',
    }, '2026-12-02T00:00:00Z');

    return { root, origin };
  });

  assert.throws(() => decisionSource(archives, '2026-12:1'), /Ambiguous/);
  assert.equal(decisionSource(archives, '2026-12:1', 'inline')?.kind, 'typed');
  assert.equal(decisionSource(archives, '2026-12:1', 'other'), undefined);
});

test('refuses an old installed writer and a live plugin marker even off the main path', (t) => {
  const home = realpathSync(makeTempDir(t));
  const config = join(home, 'custom');
  const plugins = join(config, 'plugins');
  const target = { home, config, origin: 'inline' };
  const directory = join(plugins, 'data/autonomia-inline');
  const name = 'memento@local';

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(plugins, 'installed_plugins.json'), JSON.stringify({
    plugins: { [name]: [{ version: '1.0.1' }] },
  }));
  assert.throws(() => preview(target), /Incompatible writer/);
  writeFileSync(join(directory, 'afk-active'), '');
  assert.throws(() => preview(target), /active AFK/);
});

test('accepts an installed writer of a compatible version in the migration check', (t) => {
  const home = realpathSync(makeTempDir(t));
  const config = join(home, 'custom');
  const plugins = join(config, 'plugins');
  const name = 'memento@local';

  mkdirSync(plugins, { recursive: true });
  writeFileSync(join(plugins, 'installed_plugins.json'), JSON.stringify({
    plugins: { [name]: [{ version: '1.1.3' }] },
  }));
  assert.equal(preview({ home, config, origin: 'inline' }).files, 0);
});
