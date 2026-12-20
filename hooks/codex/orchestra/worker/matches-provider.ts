import { isRecord } from '../../../shared/is-record.ts';
import type { Fields } from '../../../shared/files/read-record.ts';
import type { Server } from '../../transport/open-server.ts';

const MAX_CURSORS = 10;

// In 0.178.0 config/read reports a JSON null for the built-in default.
// A missing field, or any custom provider, still needs an exact match.
export function matchesProvider(configured: unknown, parent: unknown): boolean {
  return typeof parent === 'string' && parent !== ''
    && (configured === parent || (configured === null && parent === 'openai'));
}

export function availableModel(page: Fields, name: string, effort: string): boolean {
  return Array.isArray(page.data) && page.data.some((entry: unknown) => isRecord(entry)
    && (entry.model === name || entry.id === name) && entry.hidden !== true
    && Array.isArray(entry.supportedReasoningEfforts)
    && entry.supportedReasoningEfforts.some((option: unknown) =>
      isRecord(option) && option.reasoningEffort === effort));
}

function validEntry(entry: unknown): boolean {
  return isRecord(entry)
    && (entry.model !== undefined || entry.id !== undefined)
    && [entry.model, entry.id].every((name) => name === undefined
      || (typeof name === 'string' && name.trim() !== ''))
    && (entry.hidden === undefined || typeof entry.hidden === 'boolean')
    && Array.isArray(entry.supportedReasoningEfforts)
    && entry.supportedReasoningEfforts.every((option: unknown) => isRecord(option)
      && typeof option.reasoningEffort === 'string' && option.reasoningEffort.trim() !== '');
}

// Only an exhausted, readable catalog can authorize a change of model.
export async function verifySelection(
  server: Server,
  provider: string,
  selection: { readonly model: string; readonly effort: string },
): Promise<'available' | 'unavailable'> {
  let cursor: string | undefined;
  const seen = new Set<string>();

  for (;;) {
    const page = await server.call('model/list', { modelProvider: provider, cursor });

    if (!Array.isArray(page.data) || !page.data.every(validEntry)) {
      throw new Error('Malformed model catalog. Check the provider');
    }

    const next = page.nextCursor;

    if (next !== null && next !== undefined && (typeof next !== 'string' || next.trim() === ''
      || seen.has(next) || seen.size >= MAX_CURSORS)) {
      throw new Error('Invalid model catalog pagination. Check the provider');
    }

    if (availableModel(page, selection.model, selection.effort)) {
      return 'available';
    }

    if (next === undefined) {
      throw new Error('Missing model catalog pagination. The model and effort are not available '
        + 'for verification. Check the provider');
    }

    if (next === null) {
      return 'unavailable';
    }

    cursor = next;
    seen.add(cursor);
  }
}
