import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatRules } from '../../../../../hooks/claude/orchestra/hybrid/format-rules.ts';
import { MAX_CHARACTERS } from '../../../../../hooks/claude/orchestra/policy/get-context.ts';
import { RUN_SH } from '../../../../../hooks/shared/shell/format-run-command.ts';

// Allow the runner and the state directory the full 1023 bytes of a macOS path.
test('keeps the rules with the session outcome command within the hook limit', () => {
  const dataDir = '/people/my folder/'.padEnd(1023, 'd');
  const sessionId = 's'.repeat(128);
  const rules = formatRules({ dataDir, sessionId });
  const longest = rules.replace(RUN_SH, '/'.padEnd(1023, 'r'));

  assert.ok(rules.includes(`claude/orchestra/hybrid/outcome '${ dataDir }' ${ sessionId }`));
  assert.ok(longest.length <= MAX_CHARACTERS, String(longest.length));
});
