import { isRecord } from '../../../shared/is-record.ts';
import type { Snapshot } from '../../orchestra/roles/sources.ts';
import type { WebAction } from '../../orchestra/worker/run-turn.ts';
import { judge } from './judge.ts';
import type { Finding } from './research-file.ts';
import type { RepositoryQuestion, WebQuestion } from './scope.ts';

export const MAX_CLAIMS = 8;

export type Stage = {
  readonly label: string;
  readonly input: string;
} & (
  | { readonly lane?: 'repository'; readonly mode: 'gather' | 'verify' | 'completeness' }
  | { readonly lane: 'web'; readonly mode: 'gather' | 'completeness' }
  | { readonly lane: 'web'; readonly mode: 'verify'; readonly method: 'page' | 'search' }
);

export interface Answer {
  readonly thread: string;
  readonly reply: unknown;
  readonly actions?: readonly WebAction[];
}

export type Ask = (stage: Stage) => Promise<Answer>;

export interface Citation {
  readonly claim: string;
  readonly path: string;
  readonly line: number;
  readonly endLine: number;
  readonly excerpt: string;
}

interface WebCitation {
  readonly claim: string;
  readonly url: string;
}

export interface Citations<T = Citation> {
  readonly claims: readonly T[];
  // Malformed claims and claims past the cap; a repeat is not omitted, its kept copy says it all.
  readonly omitted: number;
}

export function citations(answer: unknown): Citations {
  if (!isRecord(answer) || !Array.isArray(answer.claims)) {
    return { claims: [], omitted: 0 };
  }

  const valid = answer.claims.filter((claim: unknown): claim is Citation =>
    isRecord(claim) && typeof claim.claim === 'string' && claim.claim.trim() !== ''
    && typeof claim.path === 'string'
    && typeof claim.excerpt === 'string' && claim.excerpt.trim() !== ''
    && Number.isSafeInteger(claim.line) && Number.isSafeInteger(claim.endLine));

  return limit(answer.claims.length, valid, ({ claim, path, line, endLine, excerpt }) =>
    JSON.stringify([claim, path, line, endLine, excerpt]));
}

export function webCitations(answer: unknown): Citations<WebCitation> {
  if (!isRecord(answer) || !Array.isArray(answer.claims)) {
    return { claims: [], omitted: 0 };
  }

  const valid = answer.claims.flatMap((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.claim !== 'string' || entry.claim.trim() === ''
      || typeof entry.url !== 'string' || !/^https?:\/\/[^\s]+$/u.test(entry.url)) {
      return [];
    }

    const url = URL.parse(entry.url);

    return url?.username !== '' || url.password !== '' ? []
      : [{ claim: entry.claim, url: entry.url }];
  });

  return limit(answer.claims.length, valid, ({ claim, url }) => JSON.stringify([claim, url]));
}

function limit<T>(total: number, valid: readonly T[], key: (claim: T) => string): Citations<T> {
  const seen = new Set<string>();
  const distinct = valid.filter((claim) => {
    const id = key(claim);

    if (seen.has(id)) {
      return false;
    }

    seen.add(id);

    return true;
  });
  const claims = distinct.slice(0, MAX_CLAIMS);

  return { claims,
    omitted: total - valid.length + distinct.length - claims.length };
}

interface Check {
  readonly question: RepositoryQuestion;
  readonly gatherer: string;
  readonly claim: Citation;
  readonly label: string;
}

// Folds CRLF into LF but keeps a lone CR inside its line, so line numbers do
// not move. The verifier still reads the source as it is.
export function sourceLines(text: string): string[] {
  return text.replaceAll('\r\n', '\n').split('\n');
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

  const lines = sourceLines(source);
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
  const evidence = evidenceText(reply);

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

function evidenceText(reply: unknown): string {
  return isRecord(reply) && typeof reply.evidence === 'string'
    ? reply.evidence : 'Missing verification';
}

export async function checkWebClaim(check: {
  readonly question: WebQuestion;
  readonly gatherer: string;
  readonly claim: WebCitation;
  readonly label: string;
}, ask: Ask): Promise<Finding> {
  const { question, gatherer, claim, label } = check;
  const base = { lane: 'web', question: question.question, claim: claim.claim,
    source: claim.url } as const;
  const threads = new Set([gatherer]);

  async function verify(method: 'page' | 'search', name: string): Promise<Answer> {
    const answer = await ask({
      lane: 'web', mode: 'verify', method, label: name, input: JSON.stringify(claim),
    });

    if (answer.thread === '' || threads.has(answer.thread)) {
      throw new Error('Each web check needs a fresh conversation');
    }

    threads.add(answer.thread);

    return answer;
  }

  const page = await verify('page', `verify-web:${ label }`);
  const hasOpened = page.actions?.some((action) =>
    action.kind === 'open' && action.url === claim.url);
  const outcome = judge('page', [page.reply]);
  const evidence = evidenceText(page.reply);

  // A contradictory verdict on a readable page is not an invitation to outvote it.
  if (hasOpened === true && evidence.trim().split('\n').at(-1)?.trim() !== 'Verdict: unopened') {
    const facts = evidence.split('\n').map((line) => line.trim())
      .filter((line) => /^(?:Not shown|Shown):/.test(line));
    const isCited = facts.every((line) => {
      const fact = line.replace(/^(?:Not shown|Shown): /, '');

      return fact.startsWith(`${ claim.url } `) && fact.slice(claim.url.length).trim() !== '';
    });

    return { ...base, evidence, outcome: isCited ? outcome : 'undecided' };
  }

  async function search(number: number): Promise<unknown> {
    const answer = await verify('search', `search-web:${ label }.v${ String(number) }`);

    return answer.actions?.some((action) => action.kind === 'search') === true
      ? answer.reply : undefined;
  }

  // Keep worker launches sequential even when the first two searches agree.
  const votes = [await search(1), await search(2), await search(3)];
  const reasons = votes.map((reply) =>
    reply === undefined ? 'No search observed' : evidenceText(reply));

  return { ...base, outcome: judge('web', votes),
    evidence: `Search votes\n${ reasons.join('\n') }` };
}
