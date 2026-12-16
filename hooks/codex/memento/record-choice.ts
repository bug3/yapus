import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appendDecisionRow } from '../../shared/decisions/append-decision-row.ts';
import type { NewDecisionRecordRow } from '../../shared/decisions/decision-row-kinds.ts';
import { findQuotedLine } from '../../shared/decisions/find-quoted-line.ts';
import { parseDecisionArgs } from '../../shared/decisions/parse-decision-args.ts';
import { readDecisionRows } from '../../shared/decisions/read-decision-rows.ts';
import { withLock } from '../../shared/files/with-lock.ts';
import { parseLines } from '../../shared/handoff/session-log.ts';
import { machineRoot } from '../../shared/history/machine-root.ts';
import { findSessionFile } from '../../shared/sessions/find-session-file.ts';
import type { Hook } from '../session/read-hook.ts';
import { logId, witnessed } from '../session/prompt-proof.ts';

export type Source = Pick<Hook, 'runtime' | 'home' | 'session' | 'env'>;

export function recordChoice(
  source: Source,
  project: string,
  args: readonly string[],
): string {
  const parsed = parseDecisionArgs(args);

  if (parsed.kind !== 'request' || parsed.request.kind === 'confirm-run'
    || parsed.request.kind === 'correct-run') {
    throw new Error('Use decide, agree or correct with an exact --quote from this session');
  }

  const { request } = parsed;
  const session = logId(source.session);
  const { quote } = request;
  const quoted = findQuotedLine(project, session, quote);
  const found = findSessionFile(project, session);

  if (quoted.kind !== 'line' || found.kind !== 'file') {
    throw new Error('No typed line in this session matches the quote');
  }

  const line = parseLines(readFileSync(found.path, 'utf8')).find((entry) =>
    entry.client === 'codex' && entry.time === quoted.time && entry.session === source.session
    && typeof entry.prompt === 'string' && witnessed(source.runtime, quoted.time, entry.prompt)
    && entry.prompt.replaceAll(/\p{Zs}/gu, ' ').includes(quote.replaceAll(/\p{Zs}/gu, ' ')));

  if (line === undefined) {
    throw new Error('Missing hook evidence for this quote. Ask for explicit chat confirmation');
  }

  const store = machineRoot(source.home);
  const config = source.env.CLAUDE_CONFIG_DIR ?? join(source.home, '.claude');

  if (store === join(source.home, '.yapus') && existsSync(join(config, '.yapus/decisions'))) {
    throw new Error('An existing Claude archive requires a verified migration first');
  }

  const directory = join(store, 'decisions');
  const fields = {
    project, session, quote, quoteTime: quoted.time, choice: request.choice, origin: 'codex',
  };

  return withLock(directory, () => {
    const { rows, unreadable } = readDecisionRows(directory);

    if (unreadable > 0) {
      throw new Error('Check the unreadable decision rows before writing');
    }

    let row: NewDecisionRecordRow;

    if (request.kind === 'correct') {
      const { corrects } = request;

      if (corrects !== undefined) {
        const old = rows.find((prior) => prior.id === corrects && prior.project === project);

        if (old === undefined || Date.parse('quoteTime' in old ? old.quoteTime : old.time)
          >= Date.parse(quoted.time)) {
          throw new Error('A correction must follow the original decision in this project');
        }
      }

      row = { ...fields, ...request, kind: 'correction' };
    } else {
      row = request.kind === 'agree' ? { ...fields, kind: 'agreement' }
        : { ...fields, kind: 'typed', question: request.question };
    }

    const prior = rows.find((known) => known.kind === row.kind && known.project === project
      && known.session === session && 'quoteTime' in known && known.quoteTime === quoted.time
      && 'choice' in known && known.choice === fields.choice && known.quote === quote
      && (known.kind !== 'correction' || (request.kind === 'correct'
        && known.corrects === request.corrects))
      && (known.kind !== 'typed' || (request.kind === 'decide'
        && known.question === request.question)));

    return prior?.id ?? appendDecisionRow(directory, row, new Date().toISOString());
  });
}
