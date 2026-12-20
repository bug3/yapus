import type { Query } from './search-sessions.ts';

// Each word stands alone, so a longer word holding one, such as "devamında",
// asks for nothing; a Turkish stem may take the endings of its verb.
const CONTINUE = /(?<![\p{L}\p{N}])(?:devam|devral\p{L}*|sürdür\p{L}*|kaldığımız\p{L}*|resum(?:e|ing)|continu(?:e|ing)|pick(?:ing)?\s+up)(?![\p{L}\p{N}])/iu;
// A client, Claude also as Claude Code, counts as the source only where the
// prompt names it as one: with an ending of from, in or of (Claude'da,
// codex'ten, Codex'in), an English possessive, before a word for a session,
// or after "from". A client named as the tool to go on with, as in "continue
// using codex", is no source.
const SOURCE = /(?<![\p{L}\p{N}-])(?:from\s+(claude|codex)(?:\s+code)?(?![\p{L}\p{N}-])|(claude|codex)(?:\s+code)?(?:['’]?(?:[dt][ae](?:ki|n)?|n?[ıiuü]n)|['’]s|\s+(?:session|thread|conversation|chat|oturum|konuşma|sohbet)\p{L}*)(?![\p{L}\p{N}-]))/iu;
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
  const found = SOURCE.exec(words);
  const source = (found?.[1] ?? found?.[2])?.toLowerCase();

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
