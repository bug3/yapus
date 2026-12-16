import { limits } from '../../../shared/orchestra/limits.ts';

export interface Facts {
  readonly files: number;
  readonly modules: number;
  readonly checks: number;
  readonly decided: boolean;
  readonly slices: number;
  readonly changed: number;
  readonly code: number;
  readonly failures: number;
  readonly deep?: boolean;
  readonly shared?: boolean;
  readonly publicApi?: boolean;
  readonly master?: boolean;
  readonly risk?: boolean;
  readonly mechanical?: boolean;
  readonly rework?: boolean;
  readonly planOnly?: boolean;
  readonly bugHunt?: boolean;
}

export interface Policy {
  readonly depth: 'quick' | 'standard' | 'deep';
  readonly delegation: boolean;
  readonly planReview: boolean;
  readonly review: boolean;
  readonly whole: boolean;
  readonly hunters: number;
}

export function policy(facts: Facts): Policy {
  const isPlan = facts.planOnly === true;
  const isDeep = facts.deep === true || facts.master === true || facts.slices > 1
    || facts.changed >= 400 || facts.failures >= 2 || facts.rework === true;
  const shouldReview = !isPlan && (facts.risk === true || facts.changed > 150);
  const isQuick = facts.decided && facts.files === 1 && facts.checks === 1 && !shouldReview;
  const standard = isQuick ? 'quick' : 'standard';

  return {
    depth: isDeep ? 'deep' : standard,
    delegation: shouldReview || (!isQuick && facts.mechanical !== true) || isDeep,
    planReview: isDeep && (facts.modules > 1 || facts.publicApi === true || facts.master === true),
    review: shouldReview, whole: !isPlan && (facts.slices >= 5 || facts.shared === true),
    hunters: facts.bugHunt === true && facts.code > limits.huntLines ? 2 : 0,
  };
}
