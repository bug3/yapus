import { isRecord } from '../../../shared/is-record.ts';
import type { Fields } from '../../../shared/files/read-record.ts';
import type { Server } from '../../transport/open-server.ts';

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

export async function verifySelection(
  server: Server,
  provider: string,
  selection: { model: string; effort: string },
): Promise<void> {
  let cursor: string | undefined;
  const seen = new Set<string>();

  for (;;) {
    const page = await server.call('model/list', { modelProvider: provider, cursor });

    if (availableModel(page, selection.model, selection.effort)) {
      return;
    }

    if (typeof page.nextCursor !== 'string' || seen.has(page.nextCursor) || seen.size >= 10) {
      throw new Error('The current model and effort are not available for a managed role');
    }

    cursor = page.nextCursor;
    seen.add(cursor);
  }
}
