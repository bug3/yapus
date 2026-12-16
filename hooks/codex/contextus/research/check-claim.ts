import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../../../shared/is-record.ts';
import { sources } from '../../orchestra/roles/sources.ts';
import { judge } from './judge.ts';
import type { Finding } from './research-file.ts';
import type { Question } from './scope.ts';

export interface Stage {
  readonly label: string;
  readonly mode: 'gather' | 'verify' | 'completeness';
  readonly input: string;
}

export interface Answer {
  readonly thread: string;
  readonly reply: unknown;
}

export type Ask = (stage: Stage) => Promise<Answer>;

export interface Citation {
  readonly claim: string;
  readonly path: string;
  readonly line: number;
  readonly endLine: number;
  readonly excerpt: string;
}

export function citations(answer: unknown): Citation[] {
  if (!isRecord(answer) || !Array.isArray(answer.claims)) {
    return [];
  }

  return answer.claims.filter((claim: unknown): claim is Citation =>
    isRecord(claim) && typeof claim.claim === 'string' && typeof claim.path === 'string'
    && typeof claim.excerpt === 'string' && claim.excerpt.trim() !== ''
    && Number.isSafeInteger(claim.line) && Number.isSafeInteger(claim.endLine))
    .slice(0, 8);
}

interface Check {
  readonly question: Question;
  readonly gatherer: string;
  readonly claim: Citation;
  readonly label: string;
}

export async function checkClaim(cwd: string, check: Check, ask: Ask): Promise<Finding> {
  const { question, gatherer, claim, label } = check;
  const { path, line, endLine } = claim;
  const base = {
    question: question.question, claim: claim.claim, source: `${ path }:${ String(line) }`,
  };
  const unavailable = { ...base, outcome: 'undecided', evidence: 'Source unavailable' } as const;

  if (!question.paths.includes(path) || line < 1 || endLine < line) {
    return unavailable;
  }

  let source: string;

  try {
    sources(cwd, [path]);
    source = readFileSync(join(cwd, path), 'utf8');
  } catch {
    return unavailable;
  }

  const lines = source.split('\n');

  if (endLine > lines.length
    || !lines.slice(line - 1, endLine).join('\n').includes(claim.excerpt)) {
    return { ...unavailable, evidence: 'Cited lines or excerpt could not be verified' };
  }

  const answer = await ask({
    mode: 'verify', label,
    input: JSON.stringify({ claim: claim.claim, path, line, endLine, source }),
  });

  if (answer.thread === gatherer || answer.thread === '') {
    throw new Error('A claim must be checked in a fresh conversation');
  }

  const { reply } = answer;
  const evidence = isRecord(reply) && typeof reply.evidence === 'string'
    ? reply.evidence : 'Missing verification';

  return { ...base, outcome: judge('repository', [reply]), evidence };
}
