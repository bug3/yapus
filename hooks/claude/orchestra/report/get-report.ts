import type { ReturnWords } from '../contract/read-return-words.ts';
import type { BugHunt } from '../../../shared/settings/read-bug-hunt.ts';
import { formatReport } from './format-report.ts';
import { getAgentStats } from './get-agent-stats.ts';
import { getFindings } from './get-findings.ts';
import { getRefusals } from './get-refusals.ts';
import { getRework } from './get-rework.ts';
import { readRows } from './read-rows.ts';

// What a record is read under: the return words and the person's global bug
// hunt switch.
export interface Reading {
  readonly words: ReturnWords;
  readonly bugHunt: BugHunt;
}

// The markdown report of the record file at path with the given text.
export function getReport(path: string, text: string, { words, bugHunt }: Reading): string {
  const { rows, skipped } = readRows(text);
  const stats = getAgentStats(rows, words);
  const sessions = new Set(rows.map((row) => row.sessionId)).size;
  const times = rows.map((row) => row.time).sort();

  return formatReport({
    path,
    rowCount: rows.length,
    skipped,
    sessions,
    first: times[0],
    last: times.at(-1),
    stats,
    codex: rows.filter((row) => row.hook === 'codex'),
    findings: getFindings({ stats, rework: getRework(rows, words), sessions, bugHunt }),
    refusals: getRefusals(rows),
  });
}
