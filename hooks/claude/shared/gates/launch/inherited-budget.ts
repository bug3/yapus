import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { field, readRecord } from '../../../../shared/files/read-record.ts';
import {
  lacksAllowance, workSlot, type WorkSlot,
} from '../../../../shared/history/work-slot.ts';
import { getSettingPath, type Leaf } from '../../../../shared/settings/resolve-setting.ts';

// The marker of a budget a session inherited from the one that handed it off.
export const HANDOFF: Leaf = { plugin: 'memento', name: 'handoff.json' };

export function inheritedBudget(directory: string, session: string): string | undefined {
  const path = getSettingPath(directory, HANDOFF, session);

  if (!existsSync(path)) {
    return undefined;
  }

  let slot: WorkSlot | undefined;

  try {
    slot = readSlot(path, session);
  } catch {
    // The marker names no work to debit, so only its removal ends the refusal.
    // While the session holds a task, no command writes it anew: a claim
    // refuses then, and a release keeps the task's limit in its work record.
    return `The marker of the inherited budget ${ path } cannot be read. Removing the file `
      + 'lifts the launch limit of any task this session holds; to keep that limit with the '
      + 'task, release the task through the Memento handoff before removing the file';
  }

  if (slot === undefined) {
    return 'Unknown inherited budget. Verify the Memento handoff before launching';
  }

  if (workSlot(slot, 'take')) {
    return undefined;
  }

  // No allowance on record is not a spent one, and admits no launch either.
  return lacksAllowance(slot)
    ? 'The inherited budget is unknown, not exhausted: the previous writer recorded no '
      + 'allowance. Go on without new subagents'
    : 'The inherited budget is exhausted or the previous writer no longer owns this work';
}

// The work the marker names for the session, or undefined for a marker of
// another format. Throws when the file is no JSON object or lacks a field.
function readSlot(path: string, session: string): WorkSlot | undefined {
  const saved = readRecord(path);
  const { generation } = saved;
  const base = field(saved, 'base');

  if (saved.format !== 1 || !isAbsolute(base) || typeof generation !== 'number') {
    return undefined;
  }

  return {
    store: { base, project: field(saved, 'project') }, client: 'claude', session,
    id: field(saved, 'id'), generation,
  };
}
