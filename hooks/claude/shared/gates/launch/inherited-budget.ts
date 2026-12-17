import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { field, readRecord } from '../../../../shared/files/read-record.ts';
import { lacksAllowance, workSlot } from '../../../../shared/history/work-slot.ts';
import { getSettingPath } from '../../../../shared/settings/resolve-setting.ts';

export function inheritedBudget(directory: string, session: string): string | undefined {
  const path = getSettingPath(directory, 'handoff.json', session);

  if (!existsSync(path)) {
    return undefined;
  }

  const saved = readRecord(path);
  const { generation } = saved;
  const base = field(saved, 'base');

  if (saved.format !== 1 || !isAbsolute(base) || typeof generation !== 'number') {
    return 'Unknown inherited budget. Verify the Memento handoff before launching';
  }

  const slot = {
    store: { base, project: field(saved, 'project') }, client: 'claude', session,
    id: field(saved, 'id'), generation,
  } as const;

  if (workSlot(slot, 'take')) {
    return undefined;
  }

  // No allowance on record is not a spent one, and admits no launch either.
  return lacksAllowance(slot)
    ? 'The inherited budget is unknown, not exhausted: the previous writer recorded no '
      + 'allowance. Go on without new subagents'
    : 'The inherited budget is exhausted or the previous writer no longer owns this work';
}
