import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { field, readRecord } from '../../../../shared/files/read-record.ts';
import type { CodexRow } from '../../record-agent-row.ts';

export interface Result {
  readonly kind: CodexRow['status'] | 'refused';
  readonly status: string;
  readonly verdict: string;
  readonly text: string;
  readonly endedAt: string;
}

type State =
  | { readonly kind: 'none' | 'running' }
  | { readonly kind: 'ended'; readonly result: Result };

export function prepareDirectory(projectRoot: string, sessionId: string, agentId: string): string {
  const root = join(projectRoot, '.yapus', 'hybrid');
  const directory = join(root, sessionId, agentId);

  mkdirSync(directory, { recursive: true, mode: 0o700 });

  try {
    writeFileSync(join(root, '.gitignore'), '*\n', { flag: 'wx' });
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
      throw error;
    }
  }

  return directory;
}

// An absent job has no job.json, even if the stop hook recorded a send-back.
// A refusal has a result alone. An unreadable result throws to the gate.
export function readJob(projectRoot: string, sessionId: string, agentId: string): State {
  const directory = join(projectRoot, '.yapus', 'hybrid', sessionId, agentId);
  const path = join(directory, 'result.json');

  if (!existsSync(path)) {
    return { kind: existsSync(join(directory, 'job.json')) ? 'running' : 'none' };
  }

  const record = readRecord(path);
  const { kind } = record;

  if (kind !== 'answered' && kind !== 'refused' && kind !== 'failed' && kind !== 'stopped') {
    throw new Error(`unknown job result at ${ path }`);
  }

  return {
    kind: 'ended',
    result: {
      kind,
      status: field(record, 'status'),
      verdict: field(record, 'verdict'),
      text: field(record, 'text'),
      endedAt: field(record, 'endedAt'),
    },
  };
}
