import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { managePlugins } from '../../../hooks/codex/package/manage-plugins.ts';
import { plugin } from '../../../hooks/codex/package/resolve-plugins.ts';
import { logs } from '../../../hooks/shared/handoff/session-log.ts';
import { LIMIT } from '../../../hooks/shared/settings/read-limit.ts';
import { getSettingPath } from '../../../hooks/shared/settings/resolve-setting.ts';
import { RULE } from '../fixtures/install-probe.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import { toolReplies } from '../fixtures/tool-replies.ts';
import { codexStateRoot } from '../../../hooks/shared/store/layout/machine-store.ts';

test('two requests in one model response spend one right and create one clean reviewer',
  live, async (t) => {
    const lab = makeLab(t);
    const limit = getSettingPath(codexStateRoot(lab.env), LIMIT);
    const namespace = 'mcp__yapus_orchestra';
    const start = {
      name: 'start', namespace, args: { role: 'diff-reviewer', criteria: 'Check the export.' },
    };

    mkdirSync(dirname(limit), { recursive: true });
    writeFileSync(limit, '1');
    appendFileSync(join(lab.cwd, 'src/words.ts'), '\n');
    const probe = await runScenario(lab, ({ messages }) => {
      const body = messages.at(-1) ?? '';

      if (!body.includes('fixture-task')) {
        return { text: 'APPROVE' };
      }

      if (messages.length === 1) {
        return { batch: [start, start] };
      }

      const replies = toolReplies(body);
      const id = replies.find((reply) => reply.state === 'reserved')?.id;

      return typeof id === 'string' && !replies.some((reply) => reply.state === 'completed')
        ? { namespace, name: 'result', args: { id } } : 'finish';
    }, { install: installYapus });
    const replies = toolReplies(probe.messages.at(-1) ?? '[]');

    assert.equal(replies.filter((reply) => reply.state === 'reserved').length, 1);
    assert.equal(replies.filter((reply) => reply.state === 'over-limit').length, 1);
    assert.equal(replies.at(-1)?.verdict, 'APPROVE', probe.log.slice(-600));
    assert.equal(probe.messages.filter((body) => !body.includes('fixture-task')).length, 1);
  });

test('a read issued alongside a first patch is never advance delivery', live, async (t) => {
  const lab = makeLab(t);
  const probe = await runScenario(lab, [{ batch: ['read', 'patch'] }, 'patch', 'finish'], {
    install: () => installYapus(lab, 'ordo'),
  });

  assert.deepEqual(probe.edited, [false, false, true], probe.log.slice(-900));
  assert.equal(probe.messages[1]?.includes(RULE), true);
});

test('the reading child alone sees a rule-only marker and its brief stays out of Memento',
  live, async (t) => {
    const lab = makeLab(t);
    const marker = randomUUID();
    let hasRead = false;
    const probe = await runScenario(lab, ({ messages }) => {
      const body = messages.at(-1) ?? '';

      if (messages.length === 1) {
        return 'spawn';
      }

      // The run ends with the parent, so the parent stays until the child has read.
      if (body.includes('fixture-task')) {
        return hasRead ? 'finish' : { name: 'exec_command', args: { cmd: 'sleep 1' } };
      }

      hasRead ||= body.includes('"exec_command"');

      return hasRead ? 'finish' : 'read';
    }, { install() {
      const directory = installYapus(lab, 'ordo');

      managePlugins(lab, { directory, name: 'memento', action: 'install' });
      const root = join(lab.codex, 'plugins/cache/yapus/ordo', plugin('ordo').version);

      appendFileSync(join(root, 'standards/TYPESCRIPT.md'), `\n${ marker }\n`);
    } });
    const parents = probe.messages.filter((body) => body.includes('fixture-task'));
    const children = probe.messages.filter((body) => !body.includes('fixture-task'));

    assert.equal(readFileSync(join(lab.cwd, 'src/words.ts'), 'utf8').includes(marker), false);
    assert.equal(parents.some((message) => message.includes(marker)), false);
    assert.equal(children[0]?.includes(marker), false);
    assert.ok(children.some((message) => message.includes(marker) && message.includes(RULE)));
    assert.deepEqual(logs(lab.cwd).flatMap((log) => log.records.map((row) => row.prompt)),
      ['fixture-task']);
  });
