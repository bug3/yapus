import { sources } from '../../orchestra/roles/sources.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { type Ask, checkClaim, citations } from './check-claim.ts';
import type { Finding } from './research-file.ts';
import { followUps, type Question, type Scope } from './scope.ts';

export async function research(cwd: string, plan: Scope, ask: Ask): Promise<Finding[]> {
  const checked = new Map<string, Finding>();
  const complete = new Set<string>();
  const first = await round(plan.questions, 'Q');
  const coverage = plan.questions.map(({ question, paths }, index) => {
    const id = `Q${ String(index + 1) }`;
    const outcomes = first.filter((entry) => entry.questionId === id)
      .map((entry) => ({
        claim: entry.claim, outcome: entry.outcome, source: entry.source,
        reason: entry.evidence.slice(0, 500),
      }));

    const isOpen = !complete.has(id) || outcomes.some((entry) => entry.outcome !== 'verified');

    return { id, question, paths, outcomes, unresolved: isOpen };
  });
  const { reply } = await ask({
    label: 'completeness', mode: 'completeness',
    input: JSON.stringify({ questions: coverage }),
  });
  const extra = followUps(reply, plan.questions.flatMap((question) => question.paths), coverage);

  return [...first, ...await round(extra, 'F')];

  async function round(questions: readonly Question[], prefix: string): Promise<Finding[]> {
    const findings: Finding[] = [];

    for (const [index, question] of questions.entries()) {
      const id = `${ prefix }${ String(index + 1) }`;
      const selected = sources(cwd, question.paths);
      const response = await ask({
        mode: 'gather', label: `gather-repo:${ id }`,
        input: JSON.stringify({ question: question.question, sources: selected.text }),
      });
      const { claims, omitted } = citations(response.reply);

      if (omitted === 0 && isRecord(response.reply) && response.reply.complete === true) {
        complete.add(id);
      }

      if (claims.length === 0) {
        findings.push({
          questionId: id, question: question.question, outcome: 'undecided',
          claim: question.question,
          source: 'No citation', evidence: 'No usable claims were returned',
        });
      }

      for (const [position, claim] of claims.entries()) {
        const key = JSON.stringify([selected.tree, claim.claim, claim.path, claim.line,
          claim.endLine, claim.excerpt]);
        const finding = checked.get(key) ?? await checkClaim(selected, {
          question, gatherer: response.thread, claim,
          label: `verify-repo:${ id }.C${ String(position + 1) }`,
        }, ask);

        checked.set(key, finding);
        findings.push({ ...finding, question: question.question, questionId: id });
      }
    }

    return findings;
  }
}
