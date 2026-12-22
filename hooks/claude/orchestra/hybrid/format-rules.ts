import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Target } from '../../../shared/settings/get-target.ts';
import { formatRunCommand } from '../../../shared/shell/format-run-command.ts';
import { formatCode } from '../../shared/afk/report/format-code.ts';

const RULES = join(import.meta.dirname, 'rules.md');
const OUTCOME = 'claude/orchestra/hybrid/outcome';

// The rules with the outcome command up to the session id. An unreadable
// template throws.
export function formatRules({ dataDir, sessionId }: Target): string {
  const command = formatCode(formatRunCommand(OUTCOME, [dataDir, sessionId]));

  return readFileSync(RULES, 'utf8').replace('{outcome}', () => command);
}
