import { sources } from '../../orchestra/roles/sources.ts';
import { isRecord } from '../../../shared/is-record.ts';
import {
  type Ask, checkClaim, checkWebClaim, citations, sourceLines, webCitations,
} from './check-claim.ts';
import type { Finding } from './research-file.ts';
import {
  followUps, type Question, type RepositoryQuestion, type Scope, type WebQuestion,
} from './scope.ts';

export async function research(cwd: string, plan: Scope, ask: Ask): Promise<Finding[]> {
  const checked = new Map<string, Finding>();
  const complete = new Set<string>();
  const first = await round(plan.questions, 'Q');
  const coverage = plan.questions.map((probe, index) => {
    const id = `Q${ String(index + 1) }`;
    const outcomes = first.filter((entry) => entry.questionId === id)
      .map((entry) => ({
        claim: entry.claim, outcome: entry.outcome, source: entry.source,
        reason: entry.evidence.slice(0, 500),
      }));
    const isOpen = !complete.has(id) || outcomes.some((entry) => entry.outcome !== 'verified');
    const question = probe.lane === 'web' ? probe
      : { question: probe.question, paths: probe.paths };

    return { id, ...question, outcomes, unresolved: isOpen };
  });

  // A writer proposing public follow-ups must never have seen repository evidence.
  const local = coverage.filter((probe) => 'paths' in probe);
  const web = coverage.filter((probe) => !('paths' in probe));
  const extra: Question[] = [];

  if (local.length > 0) {
    const { reply } = await ask({
      label: 'completeness', mode: 'completeness', input: JSON.stringify({ questions: local }),
    });

    extra.push(...followUps(reply, local.flatMap((probe) => probe.paths), local));
  }

  if (web.length > 0) {
    const { reply } = await ask({
      lane: 'web', label: 'completeness-web', mode: 'completeness',
      input: JSON.stringify({ questions: web }),
    });

    extra.push(...followUps(reply, [], web));
  }

  return [...first, ...await round(extra.slice(0, 4), 'F')];

  async function round(questions: readonly Question[], prefix: string): Promise<Finding[]> {
    const findings: Finding[] = [];

    for (const [index, question] of questions.entries()) {
      const id = `${ prefix }${ String(index + 1) }`;
      const found = question.lane === 'web' ? await online(question, id)
        : await files(question, id);

      if (found.length === 0) {
        findings.push({
          ...question.lane === 'web' ? { lane: 'web' } as const : {},
          questionId: id, question: question.question, outcome: 'undecided',
          claim: question.question,
          source: 'No citation', evidence: 'No usable claims were returned',
        });
      }

      findings.push(...found.map((finding) =>
        ({ ...finding, question: question.question, questionId: id })));
    }

    return findings;
  }

  function markComplete(id: string, reply: unknown, omitted: number): void {
    if (omitted === 0 && isRecord(reply) && reply.complete === true) {
      complete.add(id);
    }
  }

  async function files(question: RepositoryQuestion, id: string): Promise<Finding[]> {
    const selected = sources(cwd, question.paths);
    const numbered = selected.files.map(({ path, text }) =>
      ({ path, lines: text === undefined ? [] : numberLines(text) }));
    const response = await ask({
      mode: 'gather', label: `gather-repo:${ id }`,
      input: JSON.stringify({ question: question.question, sources: numbered }),
    });
    const { claims, omitted } = citations(response.reply);
    const findings: Finding[] = [];

    markComplete(id, response.reply, omitted);

    for (const [position, claim] of claims.entries()) {
      const key = JSON.stringify([selected.tree, claim.claim, claim.path, claim.line,
        claim.endLine, claim.excerpt]);
      const finding = checked.get(key) ?? await checkClaim(selected, {
        question, gatherer: response.thread, claim,
        label: `verify-repo:${ id }.C${ String(position + 1) }`,
      }, ask);

      checked.set(key, finding);
      findings.push(finding);
    }

    return findings;
  }

  async function online(question: WebQuestion, id: string): Promise<Finding[]> {
    const response = await ask({
      lane: 'web', mode: 'gather', label: `gather-web:${ id }`,
      input: JSON.stringify({ question: question.question }),
    });
    const { claims, omitted } = webCitations(response.reply);
    const findings: Finding[] = [];

    markComplete(id, response.reply, omitted);

    for (const [position, claim] of claims.entries()) {
      findings.push(await checkWebClaim({
        question, gatherer: response.thread, claim, label: `${ id }.C${ String(position + 1) }`,
      }, ask));
    }

    return findings;
  }
}

// The gatherer cites these numbers, so they count the lines that the check counts.
function numberLines(text: string): string[] {
  return sourceLines(text).map((line, index) => `${ String(index + 1) }\t${ line }`);
}
