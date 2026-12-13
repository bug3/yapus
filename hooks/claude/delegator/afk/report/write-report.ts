import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { RunState } from '../../../shared/afk/state/read-run-state.ts';
import { formatHead } from './format-head.ts';
import { formatReport } from './format-report.ts';
import { getReportFacts, type RestorePoint } from './get-report-facts.ts';

export interface WrittenReport {
  // return.md in the run directory.
  readonly path: string;
  // The report's head, to print and to end the session's last message with.
  readonly head: string;
}

// Writes the run's report, return.md, from the run's files and git, the
// default branches read with env, and returns its path and its head.
export function writeReport(
  state: RunState,
  restorePoint: RestorePoint,
  env: NodeJS.ProcessEnv,
): WrittenReport {
  const facts = getReportFacts(state, restorePoint, env);

  mkdirSync(dirname(facts.reportPath), { recursive: true });
  writeFileSync(facts.reportPath, formatReport(facts));

  return { path: facts.reportPath, head: `${ formatHead(facts).join('\n') }\n` };
}
