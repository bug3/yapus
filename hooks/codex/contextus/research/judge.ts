import { isRecord } from '../../../shared/is-record.ts';

export type Vote = 'supported' | 'unsupported' | 'unopened';

export type Outcome = 'verified' | 'not supported' | 'undecided';

export function vote(answer: unknown): Vote {
  if (!isRecord(answer) || typeof answer.evidence !== 'string') {
    return 'unopened';
  }

  const lines = answer.evidence.trim().split('\n').map((line) => line.trim());
  const verdict = lines.pop();
  const facts = lines.filter((line) => /^(?:Not shown|Shown):/.test(line));
  const hasVariants = lines.some((line) => !facts.includes(line)
    && /^(?:[\d.*+()[\]\s-]*)?(?:not[ _-]*)?shown\b[\s*_:=-]/i.test(line));

  if (facts.length === 0 || hasVariants || facts.some((line) => line.endsWith(':'))) {
    return 'unopened';
  }

  if (verdict === 'Verdict: supported' && facts.every((fact) => fact.startsWith('Shown:'))) {
    return 'supported';
  }

  return verdict === 'Verdict: unsupported' ? 'unsupported' : 'unopened';
}

export function judge(lane: 'web' | 'repository', answers: readonly unknown[]): Outcome {
  const votes = answers.slice(0, lane === 'web' ? 3 : 1).map(vote);
  const quorum = lane === 'web' ? 2 : 1;

  if (votes[0] === 'supported' || votes.filter((choice) => choice === 'supported').length
    >= quorum) {
    return 'verified';
  }

  return votes.filter((choice) => choice === 'unsupported').length >= quorum
    ? 'not supported' : 'undecided';
}
