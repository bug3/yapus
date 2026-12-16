import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { applyRules } from '../../../hooks/codex/ordo/apply-rules.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { type Hook, runtimePath } from '../../../hooks/codex/session/read-hook.ts';
import { RULE } from '../fixtures/install-probe.ts';
import { makeLab } from '../fixtures/make-lab.ts';

const RETURN = '  return items.map((item) => item.length);';
const FUNCTION = `export function lengths(items: string[]) {\n${ RETURN }\n}\n`;

function change(t: TestContext, added = RETURN) {
  const { cwd, env, root } = makeLab(t);
  const home = join(root, 'home');
  const file = 'src/words.ts';
  const command = [
    '*** Begin Patch', `*** Update File: ${ file }`, '@@', '-  return [];',
    `+${ added }`, '*** End Patch',
  ].join('\n');
  const hook: Hook = {
    home, env, initial: cwd, runtime: runtimePath(home, 'test'), root: SOURCE, session: 'test',
    event: 'PostToolUse', version: '1', dependencies: [], plugin: 'ordo', input: {},
  };

  return (source: string, exit = 0, reported = file) => {
    writeFileSync(join(cwd, file), source);
    const input = {
      tool_name: 'apply_patch', tool_input: { command }, cwd, turn_id: 'current',
      tool_response: `Exit code: ${ String(exit) }\nOutput:\nM ${ reported }\n`,
    };

    return JSON.stringify(applyRules({ ...hook, input }) ?? {});
  };
}

test('checks a read-only array declaration outside the edited hunk once', (t) => {
  const write = change(t);
  const result = write(FUNCTION);

  assert.ok(result.includes(RULE));
  assert.match(result, /items/);
  assert.doesNotMatch(result, /permissionDecision/);
  assert.equal(write(FUNCTION), '{}');
  assert.equal(write(`// shifted\n${ FUNCTION }`), '{}');
});

test('leaves mutable uses and already readonly parameters alone', (t) => {
  const write = change(t);

  assert.equal(write(FUNCTION.replace('string[]', 'readonly string[]')), '{}');
  assert.equal(write(FUNCTION.replace('string[]', 'ReadonlyArray<string>')), '{}');
  assert.equal(write(FUNCTION.replace(RETURN, `  items.reverse();\n${ RETURN }`)), '{}');
  const mutation = '  return items.pop();';

  assert.equal(change(t, mutation)(FUNCTION.replace(RETURN, mutation)), '{}');
});

test('reminds once for each edited function in the same file and turn', (t) => {
  const write = change(t);
  const first = `namespace A {\n${ FUNCTION.replace(RETURN, '  return items.slice();') }}\n`;
  const second = `namespace B {\n${ FUNCTION }}\n`;

  assert.ok(write(FUNCTION).includes(RULE));
  assert.ok(write(first + second).includes(RULE));
  assert.equal(write(first + second), '{}');
});

test('applies the display limit after excluding previous reminders', (t) => {
  const lines = Array.from('012345678', (i) =>
    `function read${ i }(items: string[]) { return items.slice(); }`);
  const write = change(t, lines.join('\n+'));
  const text = lines.join('\n');

  assert.doesNotMatch(write(text), /read8/);
  assert.match(write(text), /read8/);
  assert.equal(write(text), '{}');
});

test('a failed patch or a different on-disk change cannot trigger a reminder', (t) => {
  const write = change(t);

  assert.equal(write(FUNCTION, 1), '{}');
  assert.equal(write(FUNCTION, 0, 'other.ts'), '{}');
  assert.equal(write(FUNCTION.replace(RETURN, '  return items.slice();')), '{}');
});

test('does not flag a second declaration when the new line also occurs there', (t) => {
  const write = change(t);
  const changed = FUNCTION.replace('lengths(', 'copy(').replace('string[]', 'readonly string[]');

  assert.equal(write(changed + FUNCTION), '{}');
});
