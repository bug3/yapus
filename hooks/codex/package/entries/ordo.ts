import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SOURCE } from '../resolve-plugins.ts';

import type { Entry } from '../entries.ts';

export function ordo(): Entry {
  return {
    hook: 'hooks/codex/ordo/main.ts',
    skills: ['machine', 'upgrade', 'repo', 'exclude', 'include'].map((command) => ({
      name: command, program: 'hooks/ordo/portable/main.ts',
      ...command === 'machine'
        ? { description: 'Install the shared Ordo Git hooks on this machine.' } : {},
      ...command === 'repo'
        ? { guidance: 'Append typescript or go only when the user chose a language.' } : {},
    })),
    events: ['SubagentStart', 'PreToolUse', 'PostToolUse', 'PreModelRequest', 'PostCompact'],
    files: [
      ...standards(), ...hookFiles(), 'hooks/ordo/portable/main.ts',
      'hooks/ordo/exclusion/main.ts', 'hooks/ordo/machine/hook-files.json',
      'hooks/ordo/repo/files/typescript/eslint.config.ts',
      'hooks/ordo/repo/files/typescript/tsconfig.json', 'hooks/ordo/repo/files/check-names.sh',
      'hooks/ordo/repo/package/pins.json',
    ],
  };
}

// The standards ordo delivers, which orchestra's roles also read.
export function standards(): string[] {
  return ['plugins/ordo/paths.json', ...readdirSync(join(SOURCE, 'standards'))
    .filter((file) => file.endsWith('.md')).map((file) => `standards/${ file }`)];
}

function hookFiles(): string[] {
  const path = join(SOURCE, 'hooks/ordo/machine/hook-files.json');
  const list: unknown = JSON.parse(readFileSync(path, 'utf8'));

  if (!Array.isArray(list) || !list.every((file: unknown) => typeof file === 'string')) {
    throw new Error('Invalid Git hook file list');
  }

  return list.map((file) => `hooks/${ file }`);
}
