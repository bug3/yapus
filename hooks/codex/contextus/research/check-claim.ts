import { isRecord } from '../../../shared/is-record.ts';
import type { Snapshot } from '../../orchestra/roles/sources.ts';
import { judge } from './judge.ts';
import type { Finding } from './research-file.ts';
import type { Question } from './scope.ts';

export const MAX_CLAIMS = 8;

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

export interface Citations {
  readonly claims: readonly Citation[];
  // Malformed claims and claims past the cap; a repeat is not omitted, its kept copy says it all.
  readonly omitted: number;
}

export function citations(answer: unknown): Citations {
  if (!isRecord(answer) || !Array.isArray(answer.claims)) {
    return { claims: [], omitted: 0 };
  }

  const seen = new Set<string>();
  const valid = answer.claims.filter((claim: unknown): claim is Citation =>
    isRecord(claim) && typeof claim.claim === 'string' && claim.claim.trim() !== ''
    && typeof claim.path === 'string'
    && typeof claim.excerpt === 'string' && claim.excerpt.trim() !== ''
    && Number.isSafeInteger(claim.line) && Number.isSafeInteger(claim.endLine));
  const distinct = valid.filter(({ claim, path, line, endLine, excerpt }) => {
    const key = JSON.stringify([claim, path, line, endLine, excerpt]);

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);

    return true;
  });
  const claims = distinct.slice(0, MAX_CLAIMS);

  return { claims,
    omitted: answer.claims.length - valid.length + distinct.length - claims.length };
}

interface Check {
  readonly question: Question;
  readonly gatherer: string;
  readonly claim: Citation;
  readonly label: string;
}

export async function checkClaim(snapshot: Snapshot, check: Check, ask: Ask): Promise<Finding> {
  const { question, gatherer, claim, label } = check;
  const { path, line, endLine } = claim;
  const base = {
    question: question.question, claim: claim.claim, source: `${ path }:${ String(line) }`,
  };
  const unavailable = { ...base, outcome: 'undecided', evidence: 'Source unavailable' } as const;

  if (!question.paths.includes(path) || line < 1 || endLine < line) {
    return unavailable;
  }

  // Verify exactly what the gatherer saw, including the related files in its scope.
  const files = snapshot.files.filter((file) => question.paths.includes(file.path));
  const source = files.find((file) => file.path === path)?.text;

  if (source === undefined) {
    return unavailable;
  }

  // Only the comparison folds CRLF into LF: a lone CR stays inside its line, so
  // line numbers do not move, and the verifier still reads the source as it is.
  const lines = source.replaceAll('\r\n', '\n').split('\n');

  const excerpt = lines.slice(line - 1, endLine).join('\n');

  if (endLine > lines.length || claim.excerpt.trim() === ''
    || excerpt.trim() !== claim.excerpt.replaceAll('\r\n', '\n').trim()) {
    return { ...unavailable, evidence: 'Cited lines or excerpt could not be verified' };
  }

  const answer = await ask({
    mode: 'verify', label,
    input: JSON.stringify({
      claim: claim.claim, path, line, endLine, source,
      related: files.filter((file) => file.path !== path),
    }),
  });

  if (answer.thread === gatherer || answer.thread === '') {
    throw new Error('A claim must be checked in a fresh conversation');
  }

  const { reply } = answer;
  const evidence = isRecord(reply) && typeof reply.evidence === 'string'
    ? reply.evidence : 'Missing verification';

  const outcome = judge('repository', [reply]);
  const facts = evidence.split('\n').map((s) => s.trim()).filter((s) => s.startsWith('Shown:'));
  const isCited = facts.every((fact) => files.some((file) => {
    const prefix = `Shown: ${ file.path }:`;
    const number = /^([1-9]\d*)\s+\S/.exec(fact.slice(prefix.length))?.[1];

    return fact.startsWith(prefix) && Number(number) <= (file.text?.split('\n').length ?? 0);
  }));

  return { ...base, evidence,
    outcome: outcome === 'verified' && !isCited ? 'undecided' : outcome };
}
