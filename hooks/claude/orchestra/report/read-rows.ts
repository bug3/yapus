import { readFileSync } from 'node:fs';
import { isRecord } from '../../../shared/is-record.ts';
import { getAgentsPath, OUTCOMES } from '../record-agent-row.ts';
import type {
  CodexRow, EndRow, LaunchRow, OutcomeRow, ResumeRow, ReturnRow, Row,
} from '../record-agent-row.ts';

export interface Rows {
  readonly rows: readonly Row[];
  // Lines that are not a row the record writes: counted, never fatal, so a
  // damaged line costs one row and not the report.
  readonly skipped: number;
}

// A line of the record file that holds text: its number in the file, from 1,
// its text, and its row, or undefined when it is not a row the record writes.
export interface RowLine {
  readonly line: number;
  readonly text: string;
  readonly row: Row | undefined;
}

type Reader = (fields: Readonly<Record<string, unknown>>) => Row | undefined;

// One reader per hook that writes a row, keyed by the row's hook field.
const READERS: Readonly<Record<string, Reader>> = {
  launch: readLaunch,
  return: readReturn,
  end: readEnd,
  resume: readResume,
  codex: readCodex,
  outcome: readOutcome,
};

// All sessions in record order, skipping damaged lines. A missing record
// has no rows; other read errors throw.
export function readAgentRows(dataDir: string): readonly Row[] {
  let text: string;

  try {
    text = readFileSync(getAgentsPath(dataDir), 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return [];
    }

    throw error;
  }

  return readRows(text).rows;
}

// The rows in the text of the record file, one JSON line each.
export function readRows(text: string): Rows {
  const rows = readRowLines(text).map(({ row }) => row);

  return {
    rows: rows.filter((row) => row !== undefined),
    skipped: rows.filter((row) => row === undefined).length,
  };
}

// The lines of the record file's text that hold text, in the file's order,
// for a caller that needs where a row or a damaged line stands.
export function readRowLines(text: string): readonly RowLine[] {
  return text.split('\n')
    .map((line, index) => ({ text: line, line: index + 1 }))
    .filter((entry) => entry.text !== '')
    .map((entry) => ({ ...entry, row: readRow(entry.text) }));
}

function readRow(line: string): Row | undefined {
  let fields: unknown;

  try {
    fields = JSON.parse(line);
  } catch {
    return undefined;
  }

  if (!isRecord(fields) || typeof fields.hook !== 'string') {
    return undefined;
  }

  return READERS[fields.hook]?.(fields);
}

function readLaunch(fields: Readonly<Record<string, unknown>>): LaunchRow | undefined {
  const { time, sessionId, subject, allowed, reason, description } = fields;
  const hasFields = typeof time === 'string' && typeof sessionId === 'string'
    && typeof subject === 'string' && typeof allowed === 'boolean'
    && typeof reason === 'string' && typeof description === 'string';

  return hasFields
    ? {
      hook: 'launch',
      time,
      sessionId,
      subject,
      allowed,
      reason,
      description,
      toolUseId: getString(fields.toolUseId),
      promptId: getString(fields.promptId),
      model: getString(fields.model),
      effort: getString(fields.effort),
      callerId: getString(fields.callerId),
    }
    : undefined;
}

function readReturn(fields: Readonly<Record<string, unknown>>): ReturnRow | undefined {
  const { time, sessionId, subject, allowed, reason, status, length } = fields;
  const hasFields = typeof time === 'string' && typeof sessionId === 'string'
    && typeof subject === 'string' && typeof allowed === 'boolean'
    && typeof reason === 'string' && typeof status === 'string' && typeof length === 'number';

  return hasFields
    ? {
      hook: 'return',
      time,
      sessionId,
      subject,
      allowed,
      reason,
      agentId: getString(fields.agentId),
      status: stripMarks(status),
      verdict: typeof fields.verdict === 'string' ? stripMarks(fields.verdict) : undefined,
      length,
      turns: getNumber(fields.turns),
      toolUses: getNumber(fields.toolUses),
      tokens: getNumber(fields.tokens),
      durationMs: getNumber(fields.durationMs),
      model: getString(fields.model),
    }
    : undefined;
}

function readEnd(fields: Readonly<Record<string, unknown>>): EndRow | undefined {
  const { time, sessionId, subject, agentId, status, capped } = fields;
  const hasFields = typeof time === 'string' && typeof sessionId === 'string'
    && typeof subject === 'string' && typeof agentId === 'string'
    && typeof status === 'string' && typeof capped === 'boolean';

  return hasFields
    ? {
      hook: 'end',
      time,
      sessionId,
      subject,
      promptId: getString(fields.promptId),
      toolUseId: getString(fields.toolUseId),
      agentId,
      status,
      model: getString(fields.model),
      outputFile: getString(fields.outputFile),
      durationMs: getNumber(fields.durationMs),
      tokens: getNumber(fields.tokens),
      toolUses: getNumber(fields.toolUses),
      word: getString(fields.word),
      length: getNumber(fields.length),
      capped,
    }
    : undefined;
}

function readResume(fields: Readonly<Record<string, unknown>>): ResumeRow | undefined {
  const { time, sessionId, agentId, toolUseId } = fields;
  const hasFields = typeof time === 'string' && typeof sessionId === 'string'
    && typeof agentId === 'string' && typeof toolUseId === 'string';

  return hasFields ? { hook: 'resume', time, sessionId, agentId, toolUseId } : undefined;
}

function readCodex(fields: Readonly<Record<string, unknown>>): CodexRow | undefined {
  const { time, sessionId, subject, agentId, use, model, effort, access, status } = fields;
  const { tokens, durationMs } = fields;
  const hasFields = typeof time === 'string' && typeof sessionId === 'string'
    && subject === 'orchestra:codex' && typeof agentId === 'string' && typeof use === 'string'
    && typeof model === 'string' && model.startsWith('gpt-')
    && typeof effort === 'string' && typeof access === 'string'
    && (status === 'answered' || status === 'failed' || status === 'stopped')
    && typeof tokens === 'number' && typeof durationMs === 'number';

  return hasFields
    ? {
      hook: 'codex', time, sessionId, subject, agentId, use, model, effort, access, status,
      tokens, durationMs,
    }
    : undefined;
}

function readOutcome(fields: Readonly<Record<string, unknown>>): OutcomeRow | undefined {
  const { time, sessionId, subject, agentId, use } = fields;
  const outcome = OUTCOMES.find((word) => word === fields.outcome);
  const hasFields = typeof time === 'string' && typeof sessionId === 'string'
    && subject === 'orchestra:codex' && typeof agentId === 'string' && typeof use === 'string'
    && outcome !== undefined;

  return hasFields
    ? { hook: 'outcome', time, sessionId, subject, agentId, use, outcome }
    : undefined;
}

function getString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

// The return gate stores the first token of the status and the verdict line
// as is, so a "**DONE**" or a judge's "**REWORK:" or "APPROVE," reads here
// without the marks around the word.
function stripMarks(word: string): string {
  return word.replace(/^\P{L}+|\P{L}+$/gu, '');
}

function getNumber(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}
