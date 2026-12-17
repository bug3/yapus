import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { claudeHistory } from '../../../hooks/codex/memento/history/claude-history.ts';
import {
  codexHistory, selectedTurns,
} from '../../../hooks/codex/memento/history/codex-history.ts';
import { oldHistory } from '../../../hooks/codex/memento/history/old-history.ts';
import { openServer } from '../../../hooks/codex/transport/open-server.ts';
import type { Fields } from '../../../hooks/shared/files/read-record.ts';
import { type Lab, live, makeLab } from '../fixtures/make-lab.ts';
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

// A codex on PATH that prints the version and starts an app-server that closes
// after it reads the first request, so the request is written before it goes.
function fakeCli(t: TestContext, version: string) {
  const lab = makeLab(t);
  const bin = join(lab.root, 'bin');

  mkdirSync(bin);
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\n'
    + `if [ "$1" = --version ]; then echo "codex-cli ${ version }"; else read -r line; fi\n`,
  { mode: 0o755 });

  return { cwd: lab.cwd, env: { ...lab.env, PATH: `${ bin }:${ lab.env.PATH ?? '' }` } };
}

test('Codex fallback history refuses a Codex CLI of an untested version', async (t) => {
  const { cwd, env } = fakeCli(t, '0.1.0');

  await assert.rejects(oldHistory(cwd, env, { client: 'codex' }), /incompatible Codex CLI/);
});

test('Codex fallback history starts the app-server of a tested Codex CLI', async (t) => {
  const { cwd, env } = fakeCli(t, '0.178.0');

  await assert.rejects(oldHistory(cwd, env, { client: 'codex' }), /app-server closed/);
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

test('Codex history lists a thread whose cwd names the project through a symlink', async (t) => {
  const lab = makeLab(t);
  const link = join(lab.root, 'linked-project');
  const elsewhere = join(lab.root, 'elsewhere');
  const other = join(lab.root, 'other-link');
  const none: unknown = JSON.parse('null');
  const thread = { source: 'vscode', forkedFromId: none, parentThreadId: none, preview: 'p' };
  // Codex 0.178.0 lists an app-server thread with the cwd spelling its client gave.
  const rows = [
    { ...thread, id: 'linked', cwd: link, updatedAt: 3 },
    { ...thread, id: 'missing', cwd: join(lab.root, 'gone'), updatedAt: 2 },
    { ...thread, id: 'other', cwd: other, updatedAt: 1 },
  ];
  const server = {
    call: () => Promise.resolve({ data: rows }),
    close: () => undefined, stopped: Promise.resolve(),
  };

  symlinkSync(lab.cwd, link);
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, other);

  assert.deepEqual((await codexHistory(server, lab.cwd)).map((row) => row.session), ['linked']);
});

function movedThread(lab: Lab, cwd: string) {
  const none: unknown = JSON.parse('null');
  const thread = { id: 'moved', cwd, forkedFromId: none, parentThreadId: none };
  const replies = new Map<string, Fields>([
    ['thread/list', { data: [{
      ...thread, cwd: lab.cwd, source: 'cli', preview: 'p', updatedAt: 1,
    }] }],
    ['thread/read', { thread }],
    ['thread/turns/list', { data: [{ id: 'turn', status: 'completed', items: [] }] }],
  ]);
  const server = {
    call: (method: string) => Promise.resolve(replies.get(method) ?? {}),
    close: () => undefined, stopped: Promise.resolve(),
  };

  return selectedTurns(server, lab.cwd, 'moved');
}

test('Codex history reads the turns of a thread recorded under a symlink of the project',
  async (t) => {
    const lab = makeLab(t);
    const link = join(lab.root, 'old-place');

    // A project moved after its thread began, with a symlink left at the recorded path.
    symlinkSync(lab.cwd, link);

    assert.deepEqual(await movedThread(lab, link),
      [{ id: 'turn', status: 'completed', commands: [], files: [] }]);
  });

test('Codex history reads no turns of a thread recorded under another directory', async (t) => {
  const lab = makeLab(t);
  const other = join(lab.root, 'other-link');

  mkdirSync(join(lab.root, 'elsewhere'));
  symlinkSync(join(lab.root, 'elsewhere'), other);

  assert.deepEqual(await movedThread(lab, other), []);
});
