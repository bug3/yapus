import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appendDecisionRow } from '../../shared/decisions/append-decision-row.ts';
import type {
  DecisionRecordRow, NewDecisionRecordRow,
} from '../../shared/decisions/decision-row-kinds.ts';
import { findQuotedLine } from '../../shared/decisions/find-quoted-line.ts';
import { getMonthFile, MONTH_FILE_NAME } from '../../shared/decisions/get-month-file.ts';
import {
  type DecisionRequest, parseDecisionArgs,
} from '../../shared/decisions/parse-decision-args.ts';
import { readDecisionRows } from '../../shared/decisions/read-decision-rows.ts';
import { isRecord } from '../../shared/is-record.ts';
import { withLock } from '../../shared/files/with-lock.ts';
import { parseLines } from '../../shared/handoff/session-log.ts';
import { findSessionFile } from '../../shared/sessions/find-session-file.ts';
import { harnessHomes } from '../../shared/store/layout/harness-homes.ts';
import { machineRoot } from '../../shared/store/layout/machine-store.ts';
import type { Hook } from '../session/read-hook.ts';
import { logId, witnessed } from '../session/prompt-proof.ts';

export type Source = Pick<Hook, 'runtime' | 'home' | 'session' | 'env'>;

const MISSING = 'ENOENT';
const WORDS = 'decide, agree or correct with an exact --quote from this session';

type CheckedRequest = Extract<DecisionRequest, { kind: 'decide' | 'agree' | 'correct' }>;

// The rows of the decision record directory, each line no row comes from, as
// <file>:<line>, and each torn line with its number. A last line with no newline after it and
// no JSON text in it shows a row its writer died writing, and
// appendDecisionRow gives it no number, so it is torn and not unreadable.
// Every other line no row comes from is listed, a row of a kind this version
// cannot read among them, since it may correct an older row. Limit: once
// appendDecisionRow starts its next row on a new line after a torn line,
// nothing shows that line torn any more, so it is listed. Throws when a
// directory or a month file exists but cannot be read.
export function readDecisionRecord(directory: string): {
  readonly rows: readonly DecisionRecordRow[];
  readonly unreadable: readonly string[];
  readonly torn: readonly { readonly path: string; readonly line: number }[];
} {
  // Read before the rows: a row appended in between then has no line here,
  // and every line here has its row there when it has one.
  const files = monthFiles(directory).map((path) => ({
    path, lines: readFileSync(path, 'utf8').split('\n'),
  }));
  const { rows } = readDecisionRows(directory);
  const left = new Map<string, number>();

  for (const { id, n } of rows) {
    const key = JSON.stringify([id, n]);

    left.set(key, (left.get(key) ?? 0) + 1);
  }

  const unreadable = files.flatMap(({ path, lines }) => lines.flatMap((line, index) => {
    const key = line === '' ? undefined : rowKey(line);
    const count = key === undefined ? 0 : left.get(key) ?? 0;

    if (key !== undefined && count > 0) {
      left.set(key, count - 1);
    }

    const isTorn = index === lines.length - 1 && key === undefined;

    return line === '' || count > 0 || isTorn ? [] : [`${ path }:${ String(index + 1) }`];
  }));
  const torn = files.flatMap(({ path, lines }) => {
    const last = lines.at(-1) ?? '';

    return last !== '' && rowKey(last) === undefined ? [{ path, line: lines.length }] : [];
  });

  return { rows, unreadable, torn };
}

export function recordChoice(
  source: Source,
  project: string,
  args: readonly string[],
): string {
  const request = readRequest(args);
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
  const config = harnessHomes(source.env, source.home).claude;

  if (store === join(source.home, '.yapus') && existsSync(join(config, '.yapus/decisions'))) {
    throw new Error('An existing Claude archive requires a verified migration first');
  }

  const directory = join(store, 'decisions');
  const fields = {
    project, session, quote, quoteTime: quoted.time, choice: request.choice, origin: 'codex',
  };

  return withLock(directory, () => {
    const { rows, unreadable, torn } = readDecisionRecord(directory);

    if (unreadable.length > 0) {
      throw new Error(`Check the unreadable decision rows at ${ unreadable.join(', ') } `
        + 'before writing');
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

    if (prior !== undefined) {
      return prior.id;
    }

    const time = new Date().toISOString();
    const { path } = getMonthFile(directory, time);
    const last = torn.find((entry) => entry.path === path);

    // The appender starts the row on a new line, after which the torn line
    // reads as an unreadable row that refuses every later write.
    if (last !== undefined) {
      throw new Error(`Remove the torn last line ${ path }:${ String(last.line) } of the `
        + 'decision record before writing');
    }

    return appendDecisionRow(directory, row, time);
  });
}

// The words this record checks: decide, agree and correct with no row
// number. A lesson is refused by name, since the Codex side sorts none.
function readRequest(args: readonly string[]): CheckedRequest {
  const parsed = parseDecisionArgs(args);

  if (parsed.kind !== 'request') {
    throw new Error(`Use ${ WORDS }`);
  }

  const { request } = parsed;

  switch (request.kind) {
    case 'decide':
    case 'agree':
    case 'correct':
      return request;
    case 'lesson':
      throw new Error(`Codex records no lesson; use ${ WORDS }`);
    case 'correct-run':
    case 'confirm-run':
      throw new Error(`Use ${ WORDS }`);
  }
}

function monthFiles(directory: string): readonly string[] {
  try {
    return readdirSync(directory).filter((name) => MONTH_FILE_NAME.test(name)).sort()
      .map((name) => join(directory, name));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return [];
    }

    throw error;
  }
}

// The id and number of the line's row as one key; none when the line holds
// no JSON text, and one no row has when it holds no object.
function rowKey(line: string): string | undefined {
  let fields: unknown;

  try {
    fields = JSON.parse(line);
  } catch {
    return undefined;
  }

  return isRecord(fields) ? JSON.stringify([fields.id, fields.n]) : '';
}
