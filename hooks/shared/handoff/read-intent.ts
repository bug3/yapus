import type { Query } from './search-sessions.ts';

const CONTINUE = /(?:devam|devral|sürdür|kaldığımız|resume|continue|pick up)/iu;
const SOURCE = /\b(claude|codex)\b/iu;
const ID = /(?:session(?:-id)?|oturum(?:u)?(?:\s+kimliği)?|thread)\s*(?:[:#=]\s*)?([a-zA-Z0-9]+-[a-zA-Z0-9-]+)/iu;
const UUID = /\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b/iu;

export function readIntent(prompt: string): Query | undefined {
  const source = SOURCE.exec(prompt)?.[1]?.toLowerCase();
  const id = UUID.exec(prompt)?.[0] ?? ID.exec(prompt)?.[1];

  if (!CONTINUE.test(prompt) || (source === undefined && id === undefined)) {
    return undefined;
  }

  return {
    ...source === 'claude' || source === 'codex' ? { client: source } : {},
    ...id === undefined ? { query: prompt } : { id },
  };
}
