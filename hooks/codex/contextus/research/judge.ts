import { isRecord } from '../../../shared/is-record.ts';
import type { Stage } from './check-claim.ts';

export type Vote = 'supported' | 'unsupported' | 'unopened';

export type Outcome = 'verified' | 'not supported' | 'undecided';

const FENCE = /^```(?:json)?\n([\s\S]*)\n```$/;

type Reply = Readonly<Record<string, unknown>>;

const SHAPES: Readonly<Record<Stage['mode'], (reply: Reply) => boolean>> = {
  gather: (reply) => Array.isArray(reply.claims),
  verify: (reply) => typeof reply.evidence === 'string',
  completeness: (reply) => Array.isArray(reply.followUps),
};

// A worker turn carries no output schema, so its JSON may come inside one Markdown fence.
// A reply that is not JSON stays its text: a finished answer with no usable shape.
export function readReply(text: string): unknown {
  const body = FENCE.exec(text.trim())?.[1] ?? text;

  try {
    return JSON.parse(body);
  } catch {
    return text;
  }
}

export function hasShape(mode: Stage['mode'], reply: unknown): boolean {
  return isRecord(reply) && SHAPES[mode](reply);
}

// Keep the original evidence and ask the same verifier to resolve a contradiction once.
export function needsClarification(text: string): boolean {
  const answer = readReply(text);

  return isRecord(answer) && typeof answer.evidence === 'string'
    && /^\s*Not shown:/m.test(answer.evidence)
    && answer.evidence.trim().endsWith('Verdict: supported');
}

export function vote(answer: unknown): Vote {
  if (!isRecord(answer) || typeof answer.evidence !== 'string') {
    return 'unopened';
  }

  const lines = answer.evidence.trim().split('\n').map((line) => line.trim());
  const verdict = lines.pop();
  const facts = lines.filter((line) => /^(?:Not shown|Shown):/.test(line));
  const hasVariants = lines.some((line) => !facts.includes(line)
    && /^(?:[\d.*+()[\]\s-]*)?(?:not[ _-]*)?shown\b[\s*_:=-]/i.test(line));

  const hasOtherLabel = lines.some((line) => !facts.includes(line)
    && /^(?:[\s\x60*#_-]*verdict\b|[a-z][a-z_-]*:)/i.test(line));

  if (facts.length === 0 || hasVariants || hasOtherLabel
    || facts.some((line) => line.endsWith(':'))) {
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
