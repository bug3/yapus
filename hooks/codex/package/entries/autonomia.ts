import type { Entry } from '../entries.ts';

export function autonomia(): Entry {
  const program = 'hooks/codex/autonomia/commands/main.ts';

  return {
    hook: 'hooks/codex/autonomia/main.ts', events: [], files: [program],
    skills: [{
      name: 'afk', program,
      description: 'Inspect an Autonomia run. New unattended Codex writers are disabled.',
      guidance: 'Append status, or the exact user request off or undo [run]. '
        + 'Undo replaces later human edits too. A second undo restores what it replaced. '
        + 'Never open a writer or treat an unverified run as successful.',
    }],
  };
}
