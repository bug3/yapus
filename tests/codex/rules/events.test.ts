import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { dirname, join } from 'node:path';
import { buildMarket } from '../../../hooks/codex/package/build-market.ts';
import { applyRules } from '../../../hooks/codex/ordo/apply-rules.ts';
import { readHook } from '../../../hooks/codex/session/read-hook.ts';
import { handleEvent } from '../../../hooks/codex/session/run-hook.ts';
import { RULE } from '../fixtures/install-probe.ts';
import { makeLab, PATCH } from '../fixtures/make-lab.ts';

function session(t: TestContext) {
  const lab = makeLab(t);
  const market = join(lab.root, 'market');

  buildMarket(market);

  const env = { ...lab.env, PLUGIN_ROOT: join(market, 'plugins/ordo') };

  return (event: string, tool = '', command = '') => {
    const hook = readHook({
      hook_event_name: event, session_id: 'test', turn_id: 'turn', tool_name: tool,
      tool_input: { command }, prompt: command, cwd: lab.cwd,
    }, env);

    return JSON.stringify(handleEvent(hook, applyRules) ?? {});
  };
}

test('adds only general rules on startup and selects by prompt path or language', (t) => {
  const emit = session(t);
  const start = emit('SessionStart');

  assert.match(start, /P-1\./);
  assert.match(start, /NAME-1\./);
  assert.doesNotMatch(start, /TS-3\./);
  assert.ok(emit('UserPromptSubmit', '', 'Check src/words.ts').includes(RULE));
  emit('SessionStart');
  assert.ok(emit('UserPromptSubmit', '', 'Check TypeScript code').includes(RULE));
});

test('the Yapus source checkout uses built-in checks without asking for adopter setup', (t) => {
  const lab = makeLab(t);
  const market = join(lab.root, 'market');

  buildMarket(market);
  const env = { ...lab.env, PLUGIN_ROOT: join(market, 'plugins/ordo') };
  const start = () => {
    const hook = readHook({
      hook_event_name: 'SessionStart', session_id: 'source', cwd: lab.cwd,
    }, env);

    return JSON.stringify(handleEvent(hook, applyRules));
  };
  const add = (file: string) => {
    mkdirSync(dirname(join(lab.cwd, file)), { recursive: true });
    writeFileSync(join(lab.cwd, file), '');
  };

  assert.match(start(), /Repository setup missing/);
  add('plugins/ordo/paths.json');
  add('standards/PRINCIPLES.md');
  add('hooks/ordo/machine/main.ts');
  assert.match(start(), /Repository setup built-in/);
});

test('waits for a following request before crediting a read and resets after compact', (t) => {
  const emit = session(t);

  emit('SessionStart');
  assert.ok(emit('PreToolUse', 'Bash', 'cat src/words.ts').includes(RULE));
  assert.match(emit('PreToolUse', 'apply_patch', PATCH), /"deny"/);
  emit('PreModelRequest');
  assert.equal(emit('PreToolUse', 'apply_patch', PATCH), '{}');
  emit('SessionStart');
  assert.match(emit('PreToolUse', 'apply_patch', PATCH), /"deny"/);
});

test('never blocks the same unknown rule twice in one context', (t) => {
  const emit = session(t);

  emit('SessionStart');
  assert.ok(emit('PreToolUse', 'apply_patch', PATCH).includes(RULE));
  assert.doesNotMatch(emit('PreToolUse', 'apply_patch', PATCH), /"deny"/);
});

test('requires review for an opaque script and keeps Markdown free of TS rules', (t) => {
  const emit = session(t);

  emit('SessionStart');
  assert.match(emit('PreToolUse', 'Bash', 'bash mystery.sh'), /explicit paths/);
  assert.doesNotMatch(emit('PreToolUse', 'Bash', 'head README.md'), /TS-3\./);
});

test('checks only additions including a move and later files with a digest exception', (t) => {
  const emit = session(t);
  const check = (path: string) => emit('PreToolUse', 'apply_patch', `*** Begin Patch
*** Update File: a.md
@@
-old\u2014
 context\u2014
+new-
*** Update File: a.txt
*** Move to: ${ path }
@@
+new\u2014
*** End Patch`);

  emit('SessionStart');
  assert.match(check('new.md'), /U\+2014/);
  assert.doesNotMatch(check('research_0123abcd.md'), /U\+2014/);
  assert.match(check('research_0123ABCD.md'), /U\+2014/);
});
