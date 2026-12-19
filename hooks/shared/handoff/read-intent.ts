import type { Query } from './search-sessions.ts';

const CONTINUE = /(?:devam|devral|sürdür|kaldığımız|resume|continue|pick up)/iu;
const SOURCE = /\b(claude|codex)\b/iu;
const ID = /\b(?:(?:session|thread)(?:[- ]id\b)?|oturum(?:u)?(?:\s+kimliği)?)(?:\s*[:#=]\s*|\s+)([a-zA-Z0-9]+-[a-zA-Z0-9-]+)/giu;
const UUID = /\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b/giu;
const TASK = /(?:^|[^\p{L}\p{N}])(?:task|[İi]ş|görev|project|proje)(?:[- ]id|\s+kimliği)?\s*[:#=]?\s*$/iu;

export function readIntent(prompt: string): Query | undefined {
  const named = Array.from(prompt.matchAll(ID), (match) => match[1]);
  const bare = Array.from(prompt.matchAll(UUID))
    .filter((match) => !TASK.test(prompt.slice(0, match.index)))
    .map((match) => match[0]);
  const candidates = new Set([...named, ...bare]);
  const [id] = candidates;
  // The harness is read with every word holding an id removed, so the codex
  // of codex-<id> names none.
  const words = prompt.replaceAll(/[\p{L}\p{N}-]+/gu, (word) =>
    [...candidates].some((candidate) => candidate !== undefined && word.includes(candidate))
      ? ' ' : word);
  const source = SOURCE.exec(words)?.[1]?.toLowerCase();

  if (!CONTINUE.test(prompt) || candidates.size > 1
    || (named.length > 0 && /(?:\b(?:or|veya|ya da)\s+|[,;/]\s*)\w+-[\w-]+/iu.test(prompt))
    || (source === undefined && id === undefined)) {
    return undefined;
  }

  return {
    ...source === 'claude' || source === 'codex' ? { client: source } : {},
    ...id === undefined ? { query: prompt } : { id },
  };
}
