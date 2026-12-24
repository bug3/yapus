import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { runProgram } from '../../../../../hooks/codex/autonomia/afk/run-program.ts';
import { reserve, settle } from '../../../../../hooks/codex/orchestra/jobs/ledger.ts';
import type { Hook } from '../../../../../hooks/codex/session/read-hook.ts';
import { readRunRows } from '../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import { writeFinish } from '../../../../hooks/claude/autonomia/afk/finish/write-finish.ts';
import type { AfkRun } from '../../../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { type CodexRun, GOALS, makeCodexRun } from './make-codex-run.ts';
import { SESSION } from './make-place.ts';

export const REVIEW = {
  id: 'F1', text: 'read it', check: { kind: 'review', paths: ['tracked.txt'] },
} as const;

interface Review {
  readonly runId: string;
  readonly item: string;
  readonly judgeRow: number;
  readonly hash: string;
}

interface ReviewJob {
  readonly id: string;
  readonly complete: (verdict: string) => void;
}

export function reviewRun(t: TestContext): CodexRun {
  const current = makeCodexRun(t);

  writeFinish(current.run, { goals: GOALS, items: [REVIEW], fences: [] });
  writeFileSync(join(current.run.workRoot, 'tracked.txt'), 'changed\n');

  return current;
}

export function judge({ hook, run }: CodexRun): Review {
  const prepared = runProgram('record', [run.dataDir, SESSION, 'judge', 'F1'], {
    stdin: '', env: hook.env, limitMs: 10000,
  });

  assert.ok(prepared.kind === 'exited' && prepared.status === 0);

  return latestJudge(run);
}

export function latestJudge(run: AfkRun): Review {
  const row = readRunRows(run.state.runDirectory).at(-1);

  assert.ok(row?.kind === 'judge' && typeof row.fields.hash === 'string');

  return { runId: run.state.runId, item: 'F1', judgeRow: row.n, hash: row.fields.hash };
}

export function startReview(hook: Hook, binding: {
  readonly review?: Review; readonly call?: string;
}): ReviewJob {
  const directory = join(hook.runtime, 'orchestra');
  const { id } = reserve(directory, {
    role: 'diff-reviewer', generation: 1, tree: 'tree', limit: 4, capacity: 4,
    call: 'bound', ...binding,
  });

  return { id, complete: (verdict: string) =>
    settle(directory, id, { generation: 1, state: 'completed', verdict }) };
}
