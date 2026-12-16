export interface Entry {
  readonly hook: string;
  readonly events: readonly string[];
  readonly files: readonly string[];
  readonly server?: string;
}

export function entries(): Entry {
  return { hook: 'hooks/codex/session/main.ts', events: [], files: [] };
}
