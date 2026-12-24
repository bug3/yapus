import type { Job } from '../../../orchestra/jobs/ledger.ts';
import type { Hook } from '../../../session/read-hook.ts';
import { afkPlaces, programEnv } from '../afk-places.ts';
import { runProgram } from '../run-program.ts';

const LIMIT_MS = 10000;

// Only the session ledger supplies jobs. The run writer verifies each
// reservation against its judge and ignores jobs already recorded.
export function syncVerdicts(
  hook: Hook, runId: string, jobs: readonly Job[],
): void {
  const verdicts = jobs.flatMap(({ role, review, state, id, verdict }) =>
    role === 'diff-reviewer' && review?.runId === runId && state === 'completed'
      && (verdict === 'APPROVE' || verdict === 'REWORK')
      ? [{ ...review, agentId: id, verdict }] : []);

  if (verdicts.length === 0) {
    return;
  }

  const { stateDir } = afkPlaces(hook.env);
  const run = runProgram('verdict/codex', [stateDir, hook.session], {
    stdin: JSON.stringify({ runId, verdicts }),
    env: programEnv(hook.env, hook.initial), limitMs: LIMIT_MS,
  });

  if (run.kind !== 'exited' || run.status !== 0) {
    throw new Error(run.kind === 'exited' ? run.stderr : run.kind);
  }
}
