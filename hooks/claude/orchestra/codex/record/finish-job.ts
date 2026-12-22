import { basename, dirname, join } from 'node:path';
import { field, readRecord } from '../../../../shared/files/read-record.ts';
import { writeRecord } from '../../../../shared/files/write-record.ts';
import { toAgentType } from '../../../shared/to-agent-type.ts';
import { recordAgentRow } from '../../record-agent-row.ts';
import type { Brief } from '../brief/parse-brief.ts';
import type { Result } from './read-job.ts';

export interface Job extends Pick<Brief, 'access' | 'folder' | 'use' | 'model'> {
  readonly directory: string;
  readonly dataDir: string;
  readonly effort: string;
  readonly startedAt: number;
}

export function loadJob(directory: string, dataDir: string): Job {
  const record = readRecord(join(directory, 'job.json'));
  const { access } = record;

  if (access !== 'read' && access !== 'write' && access !== 'web') {
    throw new Error(`unknown job access in ${ directory }`);
  }

  return {
    directory,
    dataDir,
    access,
    effort: field(record, 'effort'),
    folder: field(record, 'folder'),
    use: field(record, 'use'),
    model: field(record, 'model'),
    startedAt: Date.parse(field(record, 'startedAt')),
  };
}

export function blocked(directory: string, kind: 'refused' | 'failed' | 'stopped',
  line: string): Result {
  return {
    kind,
    status: 'BLOCKED',
    verdict: 'none',
    text: `BLOCKED\nnone\n${ line }\njob: ${ basename(directory) }`,
    endedAt: new Date().toISOString(),
  };
}

// The result releases the caller, which can look up the row at once. A row
// that cannot be written throws and holds no answer back.
export function finishJob(job: Job, result: Result, tokens: number): void {
  try {
    recordJob(job, result, tokens);
  } finally {
    writeRecord(join(job.directory, 'result.json'), result);
  }
}

function recordJob(job: Job, result: Result, tokens: number): void {
  const { directory, dataDir, use, access, effort, model } = job;

  if (result.kind !== 'refused') {
    recordAgentRow(dataDir, {
      hook: 'codex',
      time: result.endedAt,
      sessionId: basename(dirname(directory)),
      subject: toAgentType('codex'),
      agentId: basename(directory),
      use,
      model,
      effort,
      access,
      status: result.kind,
      tokens,
      durationMs: Date.parse(result.endedAt) - job.startedAt,
    });
  }
}
