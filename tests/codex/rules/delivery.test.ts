import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyRules } from '../../../hooks/codex/ordo/apply-rules.ts';
import { advance, supply } from '../../../hooks/codex/ordo/delivery.ts';
import { selectRules } from '../../../hooks/codex/ordo/select-rules.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import type { Hook } from '../../../hooks/codex/session/read-hook.ts';
import { RULE } from '../fixtures/install-probe.ts';
import { makeLab, PATCH } from '../fixtures/make-lab.ts';

test('does not count a preview as delivery or loop on the omitted rule', (t) => {
  const { root } = makeLab(t);
  const rules = [
    { id: 'X', version: '1', body: 'ok' }, { id: 'Y', version: '2', body: 'x'.repeat(22000) },
  ];
  const request = { patch: true, paths: ['a', 'b'] };

  assert.equal(supply(root, rules, request).block, true);
  advance(root);
  assert.deepEqual(supply(root, rules, { ...request, paths: ['b', 'a'] }), {
    block: false, text: 'Delivery unconfirmed. Request an independent review.',
  });
  assert.equal(supply(root, rules, { ...request, paths: ['b'] }).block, true);
});

test('selects repository globs only in Yapus itself', (t) => {
  const lab = makeLab(t);
  const paths = ['hooks/git/forward'];

  assert.deepEqual(selectRules(SOURCE, lab.cwd, paths), []);
  assert.ok(selectRules(SOURCE, SOURCE, paths).some((rule) => rule.id === 'BASH'));
  assert.ok(selectRules(SOURCE, lab.cwd, ['.github/workflows/x.yml'])
    .some((rule) => rule.id === 'ACTIONS'));
});

test('keeps child reads separate and checks changes after opaque shell commands', (t) => {
  const lab = makeLab(t);
  const hook: Hook = {
    env: lab.env, runtime: lab.root, session: 'abc', initial: lab.cwd, root: SOURCE,
    home: lab.root, plugin: 'ordo', version: '1', dependencies: [], event: 'PreToolUse',
    input: { cwd: join(lab.cwd, 'src'), agent_id: 'reader', tool_name: 'Bash',
      tool_input: { command: 'head words.ts' } },
  };

  assert.ok(JSON.stringify(applyRules(hook)).includes(RULE));
  applyRules({ ...hook, event: 'PreModelRequest' });
  const input = { cwd: lab.cwd, tool_name: 'apply_patch', tool_input: { command: PATCH } };

  assert.match(JSON.stringify(applyRules({ ...hook, input })), /"deny"/);
  writeFileSync(join(lab.cwd, 'src/words.ts'), '// updated');
  const shell = { cwd: lab.cwd, tool_name: 'Bash', tool_input: { command: 'node edit.js' } };

  assert.ok(JSON.stringify(applyRules({ ...hook, event: 'PostToolUse', input: shell }))
    .includes(RULE));
});
