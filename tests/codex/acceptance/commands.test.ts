import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { readDecisionRows } from '../../../hooks/shared/decisions/read-decision-rows.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { listWork } from '../../../hooks/shared/history/work-record.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import { action } from './commands/action.ts';

// A tool reply as the client hands it back, its newlines escaped in the request text.
const DECISION_ID = /Output:\\n(\d{4}-\d{2}:\d+)/;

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
