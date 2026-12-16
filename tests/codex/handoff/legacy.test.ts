import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { claudeHistory } from '../../../hooks/codex/memento/history/claude-history.ts';
import {
  codexHistory, selectedTurns,
} from '../../../hooks/codex/memento/history/codex-history.ts';
import { openServer } from '../../../hooks/codex/transport/open-server.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';

test('Claude fallback checks paths inside each file and skips tools and damaged lines', (t) => {
  const lab = makeLab(t);
  const config = join(lab.root, 'custom-claude');
  const project = join(lab.cwd, 'a.b');
  const slug = project.replaceAll(/[^a-z0-9]/gi, '-');
  const dir = join(config, 'projects', slug);
  const row = {
    cwd: project, sessionId: 'old', timestamp: '2026-12-01T10:00:00Z',
    type: 'user', message: { role: 'user', content: 'TTL and cache' },
  };

  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'old.jsonl'), [
    'broken', JSON.stringify({ ...row, isMeta: true }), JSON.stringify(row),
  ].join('\n'));
  writeFileSync(join(dir, 'fake.jsonl'), JSON.stringify({
    ...row, sessionId: 'fake', cwd: join(lab.cwd, 'a-b'),
  }));
  assert.deepEqual(claudeHistory(config, project).map((entry) => entry.session), ['old']);
  assert.deepEqual(claudeHistory(config, project, 'deleted'), []);
});

test('Codex history pages by exact cwd and reads the selected turns without resuming',
  live, async (t) => {
    const lab = makeLab(t);

    await runScenario(lab, ['read', 'patch', 'finish'], { control: true });

    const server = await openServer(lab);

    try {
      const matches = await codexHistory(server, lab.cwd);

      assert.equal(matches.length, 1);
      assert.deepEqual(await codexHistory(server, lab.root), []);

      const turns = await selectedTurns(server, lab.cwd, matches[0]?.session ?? '');

      assert.match(JSON.stringify(turns), /words\.ts/);
      assert.deepEqual((await server.call('thread/loaded/list', {})).data, []);
    } finally {
      server.close();
      await server.stopped;
    }
  });
