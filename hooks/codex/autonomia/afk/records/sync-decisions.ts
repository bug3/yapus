import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { RUN_FILES } from '../../../../shared/afk/get-run-directory.ts';
import { appendDecisionRow } from '../../../../shared/decisions/append-decision-row.ts';
import { readDecisionRows } from '../../../../shared/decisions/read-decision-rows.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { parseLines } from '../../../../shared/handoff/session-log.ts';
import { projectIdentity } from '../../../../shared/history/project-identity.ts';
import { decisionsDirectory } from '../../../../shared/store/layout/machine-store.ts';
import type { Hook } from '../../../session/read-hook.ts';
import type { SessionRun } from '../read-session-run.ts';

type Identity = Pick<SessionRun, 'runId'>;

function permanentIds(directory: string, session: string, run: Identity): Map<number, string> {
  return new Map(readDecisionRows(directory).rows.flatMap((row) =>
    row.kind === 'model' && row.session === session && row.run === run.runId
      ? [[row.runRow, row.id] as const] : []));
}

// The packaged report reads the same identity even when a previous hook
// appended the decision. An unavailable store leaves the id pending.
export function reportIds(
  home: string | undefined,
  session: string,
  run: Identity,
): ReadonlyMap<number, string> {
  try {
    return home === undefined || home === '' ? new Map<number, string>()
      : permanentIds(decisionsDirectory(home), session, run);
  } catch {
    return new Map<number, string>();
  }
}

// Under the session lock, replay the run log even if the shell died before
// writing the local search index. Only the hook chooses the permanent store.
export function syncDecisions(hook: Hook, run: SessionRun): {
  readonly lines: readonly string[]; readonly warning?: string;
} {
  const path = join(run.runDirectory, RUN_FILES.record);

  try {
    const rows = statSync(path, { throwIfNoEntry: false }) === undefined
      ? [] : parseLines(readFileSync(path, 'utf8'));
    const decisions = rows.filter((row) => row.kind === 'decision');

    if (decisions.length === 0) {
      return { lines: [] };
    }

    const directory = decisionsDirectory(hook.home);
    const { session } = hook;
    // Codex's decision record knows a project by its primary checkout, also
    // for a session opened in a linked worktree or a subdirectory.
    const project = projectIdentity(hook.initial, hook.env).primary;
    const ids = permanentIds(directory, session, run);
    const lines = decisions.map(({ n, subject, choice, reason, source, question, time }) => {
      if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1
        || typeof subject !== 'string' || typeof choice !== 'string'
        || typeof reason !== 'string' || typeof source !== 'string') {
        throw new Error(`Invalid decision in ${ path }`);
      }

      const text = question === undefined ? undefined
        : rows.find((row) => row.kind === 'question' && row.n === question)?.text;
      const id = ids.get(n) ?? appendDecisionRow(directory, {
        kind: 'model', project, session, run: run.runId, runRow: n,
        subject, choice, reason, source, ...typeof text === 'string' ? { question: text } : {},
      }, time);

      ids.set(n, id);

      return `Decision ${ String(n) } in your decision record: ${ id }.`;
    });

    return { lines };
  } catch (error) {
    return {
      lines: [],
      warning: 'The decisions remain in the run. Permanent ids pending. '
        + `Check the decision store. ${ getFirstLine(error) }`,
    };
  }
}
