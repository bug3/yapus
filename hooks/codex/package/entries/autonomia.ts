import type { Entry } from '../entries.ts';

// Claude Code's afk programs the Codex adapters run through hooks/run.sh.
const PROGRAMS = 'hooks/claude/autonomia/afk';
// A tool call or an approval whose hook fails is refused only in a repository
// where a Codex run stands, as Claude Code's registration does with its marker.
const GUARD = {
  timeout: 60, onFailure: 'block',
  suffix: '|| { m="$(git rev-parse --git-common-dir 2>/dev/null)/yapus-codex-afk" '
    + '&& [ -e "$m" ] && exit 2; exit 0; }',
} as const;

export function autonomia(): Entry {
  const program = 'hooks/codex/autonomia/commands/main.ts';

  return {
    hook: 'hooks/codex/autonomia/main.ts',
    events: ['PreToolUse', 'PermissionRequest', 'Stop'],
    handlers: {
      PreToolUse: GUARD, PermissionRequest: GUARD, Stop: { timeout: 3600 },
      UserPromptSubmit: { timeout: 120 }, SessionStart: { timeout: 30 },
    },
    files: [
      program, 'hooks/codex/autonomia/afk/codex-note.md', 'hooks/run.sh',
      'hooks/node-check/main.ts',
      ...['door', 'stop', 'prompt', 'command', 'recall', 'record', 'finish']
        .map((name) => `${ PROGRAMS }/${ name }/main.ts`),
      `${ PROGRAMS }/command/run.md`, `${ PROGRAMS }/recall/pointer.md`,
      // prompt/shell-step.sh is a link to this file, which the package refuses.
      `${ PROGRAMS }/door/shell-step.sh`,
    ],
    skills: [{
      name: 'afk', program,
      description: 'Start, check, end or undo an Autonomia run in this Codex session.',
      guidance: 'The autonomia hook has already acted on this request. After a start, read the '
        + 'whole run text at the path in your context before anything else and follow it; a '
        + 'refused start is no run. Off and undo were done by the hook: report its message. '
        + 'For status, append status and show the output. Never start, end or undo a run '
        + 'yourself.',
    }],
  };
}
