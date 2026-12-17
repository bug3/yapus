import { limits } from '../../../../shared/orchestra/limits.ts';
import {
  describeInvalidBugHunt, tryReadBugHunt,
} from '../../../../shared/settings/read-bug-hunt.ts';
import { toAgentType } from '../../../shared/to-agent-type.ts';
import { countCodeLines, countCodeLinesFromBase } from './count-code-lines.ts';

// The most changed non-test code lines a change holds with no bug hunt, and
// the bug-hunters a larger one gets; the one place of both numbers.
const MOST_LINES = limits.huntLines;
const BUG_HUNTERS = 'two';

export interface Change {
  readonly dataDir: string;
  readonly sessionId: string;
  readonly projectRoot: string;
  readonly tip: string;
  // The branch the change was built on, when the default branches do not hold
  // it yet; undefined counts from the nearest default branch.
  readonly base: string | undefined;
  // The environment git runs with.
  readonly env: NodeJS.ProcessEnv;
}

export type BugHuntLine =
  | { readonly kind: 'line'; readonly text: string }
  | { readonly kind: 'failure'; readonly detail: string };

// The line that tells the main agent whether to launch the bug hunt on the
// change: none while the session's switch is off, which counts nothing; else
// the bug-hunters on the range from the merge base to the tip when the change
// holds more than the most lines, or none. A switch file that holds neither on
// nor off or cannot be read, or a count that fails, is a failure. Reads the switch and the
// repository; writes nothing.
export function getBugHuntLine(change: Change): BugHuntLine {
  const { dataDir, sessionId, projectRoot, tip, base, env } = change;
  const bugHunt = tryReadBugHunt(dataDir, sessionId);

  if (bugHunt.kind === 'unreadable') {
    return { kind: 'failure', detail: bugHunt.detail };
  }

  if (bugHunt.kind === 'invalid') {
    return {
      kind: 'failure',
      detail: `${ describeInvalidBugHunt(bugHunt.path) }; the person writes on or off there`,
    };
  }

  if (bugHunt.value === 'off') {
    return { kind: 'line', text: `bug hunt: none, the switch is off (${ bugHunt.source })` };
  }

  const count = base === undefined
    ? countCodeLines(projectRoot, tip, env)
    : countCodeLinesFromBase(projectRoot, { tip, base }, env);

  if (count.kind === 'failure') {
    return count;
  }

  const lines = `${ String(count.lines) } changed non-test code lines`;
  const text = count.lines > MOST_LINES
    ? `bug hunt: launch ${ BUG_HUNTERS } ${ toAgentType('bug-hunter') } on ${ count.range } `
      + `(${ lines }, over ${ String(MOST_LINES) })`
    : `bug hunt: none, ${ lines }, at most ${ String(MOST_LINES) }`;

  return { kind: 'line', text };
}
