import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { plugin } from '../../../hooks/codex/package/resolve-plugins.ts';
import { readDecisionRows } from '../../../hooks/shared/decisions/read-decision-rows.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { listWork } from '../../../hooks/shared/history/work-record.ts';
import { LIMIT } from '../../../hooks/shared/settings/read-limit.ts';
import { getSettingPath } from '../../../hooks/shared/settings/resolve-setting.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { type Lab, live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import { codexStateRoot } from '../../../hooks/shared/store/layout/machine-store.ts';

// A tool reply as the client hands it back, its newlines escaped in the request text.
const DECISION_ID = /Output:\\n(\d{4}-\d{2}:\d+)/;

function action(lab: Lab, name: string, args: string) {
  const base = join(lab.codex, 'plugins/cache/yapus', name, plugin(name).version);
  const command = join(base, 'hooks/codex', name, 'commands/main.ts');

  return { name: 'exec_command', args: { cmd: `node "${ command }" ${ args }` } };
}

test('installed commands link the typed choice, the real check, and the initial budget',
  live, async (t) => {
    const lab = makeLab(t);
    // The checkpoint names the decision id that the record command printed.
    const probe = await runScenario(lab, ({ messages }) => [
      action(lab, 'memento', 'record decide --question TTL --choice 10 --quote "ten minutes"'),
      action(lab, 'orchestra', 'status run -- node --version'),
      action(lab, 'memento', `handoff checkpoint cache 1 checked cleanup ${
        DECISION_ID.exec(messages[1] ?? '')?.[1] ?? 'missing' }`),
    ][messages.length - 1] ?? 'finish', {
      install: installYapus, prompt: 'Use ten minutes', store: 'writable',
    });
    const base = join(lab.root, 'home/.yapus');
    const project = projectIdentity(lab.cwd, lab.env).id;
    const [work] = listWork({ base, project });
    const [decision] = readDecisionRows(join(base, 'user-data', 'decisions')).rows;

    assert.equal(work?.point.check?.exit, 0, probe.log.slice(-1400));
    assert.equal(work.remaining, 60);
    assert.equal(decision?.kind, 'typed');
    assert.deepEqual(work.point.decisions, [decision.id]);
  });

test('an installed command refused its store write records no decision', live, async (t) => {
  const lab = makeLab(t);
  const probe = await runScenario(lab, [
    action(lab, 'memento', 'record decide --question TTL --choice 10 --quote "ten minutes"'),
    'finish',
  ], { install: installYapus, prompt: 'Use ten minutes', store: 'refused' });
  const base = join(lab.root, 'home/.yapus');
  const replies = probe.messages.at(-1) ?? '';

  assert.match(replies, /Process exited with code 2/, probe.log.slice(-1400));
  assert.ok(replies.includes(base), replies.slice(-1400));
  assert.deepEqual(readDecisionRows(join(base, 'user-data', 'decisions')).rows, []);
});

test('only a typed limit request may raise the current allowance', live, async (t) => {
  const lab = makeLab(t);
  const probe = await runScenario(lab, [
    action(lab, 'orchestra', 'agent-limit 1'),
    action(lab, 'orchestra', 'agent-limit 90'),
    'finish',
  ], {
    install: installYapus, prompt: '$orchestra:agent-limit 1', store: 'writable',
  });
  const session = /"thread_id":"([^"]+)"/.exec(probe.log)?.[1];

  assert.ok(session !== undefined);
  const target = getSettingPath(codexStateRoot(lab.env), LIMIT, session);

  assert.equal(readFileSync(target, 'utf8'), '1\n');
  assert.match(probe.messages.at(-1) ?? '', /explicit user request/);
});

test('a selected Orchestra skill binds the limit only to this session and value', live,
  async (t) => {
    const lab = makeLab(t);
    const path = join(lab.codex, 'plugins/cache/yapus/orchestra', plugin('orchestra').version,
      'skills/agent-limit/SKILL.md');
    const prompt = `[$orchestra:agent-limit](${ path }) 120`;
    const probe = await runScenario(lab, [
      action(lab, 'orchestra', 'agent-limit 120 --global'),
      action(lab, 'orchestra', 'agent-limit 121'),
      action(lab, 'orchestra', 'agent-limit 120'),
      action(lab, 'orchestra', 'agent-limit 120'),
      'finish',
    ], { install: installYapus, prompt, store: 'writable' });
    const session = /"thread_id":"([^"]+)"/.exec(probe.log)?.[1];

    assert.ok(session !== undefined);
    const directory = codexStateRoot(lab.env);

    assert.equal(existsSync(getSettingPath(directory, LIMIT)), false);
    assert.equal(readFileSync(getSettingPath(directory, LIMIT, session), 'utf8'), '120\n');
    const replies = probe.messages.at(-1) ?? '';
    const exits = Array.from(replies.matchAll(/Process exited with code (\d+)/g), (m) => m[1]);

    assert.deepEqual(exits, ['2', '2', '0', '2']);
    assert.equal(replies.match(/explicit user request/g)?.length, 3);
  });
