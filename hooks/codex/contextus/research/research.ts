import { sources } from '../../orchestra/roles/sources.ts';
import { type Ask, checkClaim, citations } from './check-claim.ts';
import type { Finding } from './research-file.ts';
import { followUps, type Question, type Scope } from './scope.ts';

export async function research(cwd: string, plan: Scope, ask: Ask): Promise<Finding[]> {
  const first = await round(plan.questions, 'Q');
  const { reply } = await ask({
    label: 'completeness', mode: 'completeness',
    input: JSON.stringify({ questions: plan.questions,
      outcomes: first.map(({ question, outcome }) =>
        ({ question, outcome })) }),
  });
  const extra = followUps(reply, plan.questions.flatMap((question) => question.paths));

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
      const claims = citations(response.reply);

      if (claims.length === 0) {
        findings.push({
          question: question.question, outcome: 'undecided', claim: question.question,
          source: 'No citation', evidence: 'No usable claims were returned',
        });
      }

      for (const [position, claim] of claims.entries()) {
        findings.push(await checkClaim(cwd, {
          question, gatherer: response.thread, claim,
          label: `verify-repo:${ id }.C${ String(position + 1) }`,
        }, ask));
      }
    }

    return findings;
  }
}
