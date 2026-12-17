import { renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeRecord } from '../../../shared/files/write-record.ts';
import type { Handover } from '../guard/check-host.ts';

export type Phase = 'ready' | 'checking' | 'waiting' | 'held' | 'cancelled'
  | 'expired' | 'failed' | 'lost' | 'finished';

export interface Result {
  readonly id: string;
  readonly exit: number;
  readonly seconds: number;
  readonly stamp: string;
}

export interface State {
  readonly format: 1;
  readonly id: string;
  readonly root: string;
  readonly repository: string;
  readonly controller: number;
  readonly start: number;
  readonly deadline: number;
  readonly handover: Handover;
  readonly allowed: readonly string[];
  readonly phase: Phase;
  readonly baseline: string;
  readonly point: string;
  readonly revision: number;
  readonly stamp: string;
  readonly results: readonly Result[];
  readonly processes: readonly number[];
  readonly notes: readonly string[];
  readonly review?: { readonly stamp: string; readonly verdict: 'APPROVE' | 'REWORK' };
}

export function saveState(directory: string, state: State): void {
  const { backups } = state.handover;
  const next = join(directory, 'return.md.new');
  const text = [
    `# AFK ${ state.id }`, '', `State ${ state.phase }`,
    `Workspace ${ state.root }`, `Started at ${ state.baseline }`,
    `Deadline ${ new Date(state.deadline).toISOString() }`,
    `Revision ${ String(state.revision) } on ${ state.stamp }`,
    '', '## Finish checks', '',
    ...state.handover.checks.map((check) => {
      const proof = state.results.find((entry) => entry.id === check.id);

      const outcome = proof === undefined ? 'unverified' : `exit ${ String(proof.exit) }`;

      return `- ${ check.id } ${ outcome }`;
    }),
    '', '## Decisions and interruptions', '', ...state.notes.map((note) => `- ${ note }`),
    '', '## Recovery', '',
    'Undo restores the handover including later human edits. Undo again to bring them back.',
    'Ignored files are outside the restore point unless listed as backups.',
    `Backups: ${ backups.length > 0 ? backups.join(', ') : 'none' }`, '',
  ].join('\n');

  writeRecord(join(directory, 'run.json'), state);
  writeFileSync(next, text, { mode: 0o600 });
  renameSync(next, join(directory, 'return.md'));
}
