import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { SOURCE } from './resolve-plugins.ts';

export interface Entry {
  readonly hook: string;
  readonly events: readonly string[];
  readonly files: readonly string[];
  readonly server?: string;
}

export function entries(name: string): Entry {
  if (name === 'orchestra') {
    return {
      hook: 'hooks/codex/orchestra/main.ts', events: ['PreToolUse'],
      server: 'hooks/codex/orchestra/mcp/main.ts',
      files: ['plugins/orchestra/agents/diff-reviewer.md', ...standards()],
    };
  }

  if (name === 'ordo') {
    return {
      hook: 'hooks/codex/ordo/main.ts',
      events: ['SubagentStart', 'PreToolUse', 'PostToolUse', 'PreModelRequest', 'PostCompact'],
      files: standards(),
    };
  }

  return { hook: 'hooks/codex/session/main.ts', events: [], files: [] };
}

function standards(): string[] {
  return ['plugins/ordo/paths.json', ...readdirSync(join(SOURCE, 'standards'))
    .filter((file) => file.endsWith('.md')).map((file) => `standards/${ file }`)];
}
