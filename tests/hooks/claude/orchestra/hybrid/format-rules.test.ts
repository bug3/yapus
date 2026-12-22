import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { formatRules } from '../../../../../hooks/claude/orchestra/hybrid/format-rules.ts';
import { MAX_CHARACTERS } from '../../../../../hooks/claude/orchestra/policy/get-context.ts';
import { RUN_SH } from '../../../../../hooks/shared/shell/format-run-command.ts';

test('puts the slice id before codex only for the agent building a slice', () => {
  const rules = formatRules({ dataDir: '/d', sessionId: 's1' });
  const plan = join(import.meta.dirname, '../../../../../hooks/claude/shared/hybrid/places',
    'write-plan.md');

  for (const text of [rules, readFileSync(plan, 'utf8')]) {
    assert.ok(text.includes('[deep] codex: <what for>'));
    assert.ok(text.includes('[deep] S3 codex: <what for>'));
  }
});

// Allow the runner and the state directory the full 1023 bytes of a macOS path.
test('keeps the rules with the session outcome command within the hook limit', () => {
  const dataDir = '/people/my folder/'.padEnd(1023, 'd');
  const sessionId = 's'.repeat(128);
  const rules = formatRules({ dataDir, sessionId });
  const longest = rules.replace(RUN_SH, '/'.padEnd(1023, 'r'));

  assert.ok(rules.includes(`claude/orchestra/hybrid/outcome '${ dataDir }' ${ sessionId }`));
  assert.ok(longest.length <= MAX_CHARACTERS, String(longest.length));
});
