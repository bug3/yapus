import { existsSync } from 'node:fs';
import { appendDecisionRow } from '../../../shared/decisions/append-decision-row.ts';
import { readDecisionRows } from '../../../shared/decisions/read-decision-rows.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { withLock } from '../../../shared/files/with-lock.ts';
import { decisionsDirectory } from '../../../shared/store/layout/machine-store.ts';
import type { Hook } from '../../session/read-hook.ts';
import { localDecisions, type SessionRun } from './read-session-run.ts';

// Only the hook chooses the permanent directory and the project and run identity.
// Serialize replay so a Stop beside off cannot append the same run row twice.
export function syncDecisions(hook: Hook, run: SessionRun): string | undefined {
  const local = localDecisions(run.runDirectory);

  if (!existsSync(local)) {
    return undefined;
  }

  try {
    withLock(local, () => {
      appendPending(hook, run, local);
    });
  } catch (error) {
    return `The decisions remain in the run. Check the decision store. ${ getFirstLine(error) }`;
  }

  return undefined;
}

function appendPending(hook: Hook, run: SessionRun, local: string): void {
  const directory = decisionsDirectory(hook.home);
  const { session } = hook;
  const { projectRoot: project, runId } = run;

  const recorded = new Set(readDecisionRows(directory).rows.flatMap((row) =>
    row.kind === 'model' && row.project === project && row.session === session
      && row.run === runId ? [row.runRow] : []));

  for (const row of readDecisionRows(local).rows) {
    if (row.kind === 'model' && row.project === project && row.session === session
      && row.run === runId && !recorded.has(row.runRow)) {
      const { runRow, subject, choice, reason, source, question } = row;

      appendDecisionRow(directory, {
        kind: 'model', project, session, run: runId, runRow, subject, choice, reason, source,
        ...question === undefined ? {} : { question },
      }, row.time);
      recorded.add(runRow);
    }
  }
}
