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
  assert.equal(supply(root, rules, { ...request, paths: ['b', 'a'] }).block, false);
  assert.equal(supply(root, rules, { ...request, paths: ['b'] }).block, true);
});

test('adds the rules a denial left out to the retry context and names the rest', (t) => {
  const { root } = makeLab(t);
  const rules = [
    { id: 'X', version: '1', body: 'ok' },
    { id: 'Y', version: '2', body: 'y'.repeat(8000) },
    { id: 'Z', version: '3', body: 'z'.repeat(22000) },
  ];
  const request = { patch: true, paths: ['a'] };

  assert.deepEqual(supply(root, rules, request), {
    block: true, text: 'ok\n\nRules that did not fit: Y, Z. The retry adds what fits as context.',
  });
  advance(root);
  assert.deepEqual(supply(root, rules, request), {
    block: false,
    text: `${ 'y'.repeat(8000) }\n\nRules that did not fit: Z. Delivery unconfirmed: `
      + 'this patch was written before these rules. Request an independent review.',
  });
});

test('asks for a review when the retry adds every rule the denial left out', (t) => {
  const { root } = makeLab(t);
  const rules = [
    { id: 'X', version: '1', body: 'ok' }, { id: 'Y', version: '2', body: 'y'.repeat(8000) },
  ];
  const request = { patch: true, paths: ['a'] };

  assert.equal(supply(root, rules, request).block, true);
  advance(root);
  assert.deepEqual(supply(root, rules, request), {
    block: false,
    text: `${ 'y'.repeat(8000) }\n\nDelivery unconfirmed: this patch was written before `
      + 'these rules. Request an independent review.',
  });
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
