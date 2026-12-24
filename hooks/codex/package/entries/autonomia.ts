import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readNote } from '../../autonomia/afk/read-note.ts';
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

// Only the staged copies change. Refuse a build if the upstream wording
// or report binding changes, before a local id can be shown as permanent.
export function adaptAutonomia(root: string): void {
  const programs = join(root, PROGRAMS);
  const places = join(root, 'hooks/claude/shared/hybrid/places');

  mkdirSync(places, { recursive: true });
  writeFileSync(join(places, 'run.md'), 'While such a step runs and a part is left on files '
    + 'that no plan slice names and nobody changes, use Orchestra start with role claude, '
    + 'use hands and its paths. Review its proposal before applying and testing it.');
  writeFileSync(join(places, 'direction.md'), '- Unless one still runs, use Orchestra start with '
    + 'role claude, use companion. Give goals, progress and blockers without private logs. '
    + 'Continue the direction check without waiting for the answer.');
  adapt(join(programs, 'command/get-outcome.ts'), [
    ["getHybridLines(target, 'run')",
      "handover.nestedSessions ? getHybridLines(target, 'run') : ''"],
  ]);
  adapt(join(programs, 'stop/nudge/get-nudge.ts'), [
    ["getHybridLines(runStop.target, 'direction')",
      "state.nestedSessions ? getHybridLines(runStop.target, 'direction') : ''"],
  ]);

  adapt(join(programs, 'command/run.md'), [
    ['# /afk run\n', `# /afk run\n\n${ readNote() }`],
  ]);
  // Claude's usage window cannot tell Codex how much of its own account remains.
  adapt(join(programs, 'stop/main.ts'), [
    ["import { runClaude } from '../limit/read-weekly-limit.ts';\n", ''],
    ['    readLimit: runClaude,\n', ''],
  ]);
  // Only the command knows which indexed run it actually restored.
  adapt(join(programs, 'command/words/get-word-outcome.ts'), [
    ['text: `${ ending.head }${ formatUndone(found.name, outcome, workTree) }`',
      'text: JSON.stringify({ runDirectory, '
      + 'text: `${ ending.head }${ formatUndone(found.name, outcome, workTree) }` })'],
  ]);
  adapt(join(programs, 'record/apply-record.ts'), [
    ["and row ${ written.id } of the person's ", "locally, pending in the person's "],
    ['text: formatSearch(found, projectRoot)',
      "text: 'Local search (pending ids)\\n' + formatSearch(found, projectRoot)"],
  ]);
  adapt(join(programs, 'report/get-report-facts.ts'), [
    ['import { basename, dirname, join }',
      "import { reportIds } from '../../../../codex/autonomia/afk/records/sync-decisions.ts';\n"
      + 'import { basename, dirname, join }'],
    ['recordIds: getRecordIds(state),',
      "recordIds: { kind: 'read', ids: reportIds(env.HOME, "
      + 'basename(dirname(state.runDirectory)), state) },'],
  ]);
  // The report's file, unlike a hook's answer, passes no to-codex-words.ts,
  // and Codex's memento takes a decision by its permanent id, not its number.
  adapt(join(programs, 'report/format-head.ts'), [
    ["- Answer by number: `<n> ok` confirms a decision, '",
      "- Answer with the decision\\'s permanent id from this report: say that it '"],
    ["'`<n> -> <choice>` corrects it.'", "'stands, or name the choice that corrects it.'"],
    ['formatCode(`/afk undo $', 'formatCode(`$autonomia:afk undo $'],
    ['since /afk off and /afk undo end', 'since $autonomia:afk off and $autonomia:afk undo end'],
    ['you ended the run with /afk off or `', 'you ended the run with $autonomia:afk off or `'],
    ['`/afk undo${ offNote }', '`$autonomia:afk undo${ offNote }'],
  ]);
  // The report gives this cause when it cannot count the launches.
  adapt(join(programs, 'state/get-run-state-directory.ts'), [
    ['when no /afk run is', 'when no $autonomia:afk run is'],
  ]);
  adapt(join(programs, 'report/format-report.ts'), [
    ["const NOT_WRITTEN = 'not written';", "const NOT_WRITTEN = 'pending';"],
    ['precedent, ${ row.precedents', 'precedent, pending local ids ${ row.precedents'],
  ]);
}

function adapt(path: string, edits: readonly (readonly [string, string])[]): void {
  const adapted = edits.reduce((source, [expected, replacement]) => {
    if (source.split(expected).length !== 2) {
      throw new Error(`Autonomia cannot adapt ${ path }. Check the Codex package.`);
    }

    return source.replace(expected, () => replacement);
  }, readFileSync(path, 'utf8'));

  writeFileSync(path, adapted);
}

export function autonomia(): Entry {
  const program = 'hooks/codex/autonomia/commands/main.ts';

  return {
    hook: 'hooks/codex/autonomia/main.ts',
    events: ['PreToolUse', 'PermissionRequest', 'Stop'],
    handlers: {
      PreToolUse: GUARD, PermissionRequest: GUARD,
      Stop: { timeout: 3600, suffix: '|| exit 0' },
      UserPromptSubmit: { timeout: 600 }, SessionStart: { timeout: 30 },
    },
    files: [
      program, 'hooks/codex/autonomia/afk/codex-note.md', 'hooks/run.sh',
      'hooks/node-check/main.ts',
      ...['door', 'stop', 'prompt', 'command', 'recall', 'record', 'finish', 'verdict/codex']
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
