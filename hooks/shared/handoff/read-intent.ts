import type { Query } from './search-sessions.ts';

const CONTINUE = /(?:devam|devral|sürdür|kaldığımız|resume|continue|pick up)/iu;
const SOURCE = /\b(claude|codex)\b/iu;
const ID = /\b(?:session(?:[- ]id)?|oturum(?:u)?(?:\s+kimliği)?|thread)\s*(?:[:#=]\s*)?([a-zA-Z0-9]+-[a-zA-Z0-9-]+)/giu;
const UUID = /\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b/giu;

export function readIntent(prompt: string): Query | undefined {
  const source = SOURCE.exec(prompt)?.[1]?.toLowerCase();
  const named = Array.from(prompt.matchAll(ID), (match) => match[1]);
  const candidates = new Set(named.length > 0 ? named : prompt.match(UUID) ?? []);
  const [id] = candidates;

  if (!CONTINUE.test(prompt) || candidates.size > 1
    || (source === undefined && id === undefined)) {
    return undefined;
  }

  return {
    ...source === 'claude' || source === 'codex' ? { client: source } : {},
    ...id === undefined ? { query: prompt } : { id },
  };
}
