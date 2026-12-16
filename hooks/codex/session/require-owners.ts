import { join } from 'node:path';
import { readRecord } from '../../shared/files/read-record.ts';
import { isActive } from './run-hook.ts';

export function requireOwners(
  runtime: string,
  initial: string,
  owners: readonly string[],
): void {
  const turns = owners.map((owner) => {
    if (!isActive(runtime, owner, initial)) {
      throw new Error(`Missing ${ owner } hooks. Review and restart the session`);
    }

    const { turn } = readRecord(join(runtime, owner, 'active.json'));

    if (typeof turn !== 'string' || turn === '') {
      throw new Error(`Missing ${ owner } prompt receipt`);
    }

    return turn;
  });

  if (new Set(turns).size !== 1) {
    throw new Error('Stale hook registration. Verify all selected plugins for this turn');
  }
}
