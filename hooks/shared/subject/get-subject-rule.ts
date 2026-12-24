import types from '../catalogs/types.json' with { type: 'json' };
import verbs from '../catalogs/verbs.json' with { type: 'json' };
import type { Catalog } from './parse-catalog.ts';
import { canListWords } from './can-list-words.ts';
import { MAX_LENGTH } from './get-subject-violations.ts';

// Models keep a length given in words better than one in characters
// (https://arxiv.org/abs/2501.00233). Counted on 2026-12-24 over 16 days of commits by
// agents in yapus: of 1004 subjects with up to this many words after the colon 15 were
// refused for their length, of 400 longer ones 56.
const MAX_WORDS = 9;

// The line that tells an agent, before it writes a commit subject, what the
// commit hook will ask of it; undefined scopes stand for any scope of the form.
export function getSubjectRule(scopes: Catalog | undefined): string {
  return `Commit subject: type(scope): verb ..., at most ${ String(MAX_LENGTH) } characters in `
    + `all; keep it to ${ String(MAX_WORDS) } words after the colon. `
    + `Types: ${ types.join(', ') }. Verbs: ${ verbs.join(', ') }. `
    + `Scopes: ${ getAllowedScopes(scopes) }.`;
}

function getAllowedScopes(scopes: Catalog | undefined): string {
  if (scopes === undefined) {
    return 'any lowercase word';
  }

  const { path, words } = scopes;

  return canListWords(words)
    ? `${ words.join(', ') }; a new scope enters ${ path } in the commit that first uses it`
    : `those of ${ path }`;
}
