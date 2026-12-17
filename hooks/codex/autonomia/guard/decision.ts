interface Facts {
  readonly outside: boolean;
  readonly needsPerson: boolean;
  readonly agreement?: string;
  readonly plan?: string;
  readonly project?: string;
  readonly precedent?: string;
  readonly recommendation: string;
}

export function decision(facts: Facts): { source: string; text: string } {
  if (facts.outside) {
    return { source: 'guard', text: 'Skip and report the external or unverified step' };
  }

  if (facts.needsPerson) {
    return { source: 'person', text: 'Wait for the person' };
  }

  for (const source of ['agreement', 'plan', 'project', 'precedent'] as const) {
    const text = facts[source];

    if (text !== undefined && text !== '') {
      return { source, text };
    }
  }

  return { source: 'model', text: facts.recommendation };
}
