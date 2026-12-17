import { join } from 'node:path';
import { withLock } from '../files/with-lock.ts';
import { writeRecord } from '../files/write-record.ts';
import { type Session, type Store, workDirectory, workRecord } from './work-record.ts';

export interface WorkSlot extends Session {
  readonly store: Store;
  readonly id: string;
  readonly generation: number;
}

// Admission is serialised by the session ledger. Debit the transferred
// right before starting a process. A crash leaves a reservation to reconcile.
export function workSlot(slot: WorkSlot, action: 'take' | 'finish', pid?: number): boolean {
  const directory = workDirectory(slot.store);

  return withLock(directory, () => {
    const work = workRecord(slot.store, slot.id);
    const owner = work.sessions.at(-1);

    if (work.released || work.generation !== slot.generation || owner?.session !== slot.session
      || owner.client !== slot.client || work.remaining === undefined) {
      return false;
    }

    const processes = [...work.processes];
    let { remaining } = work;

    if (action === 'take') {
      if (remaining < 1) {
        return false;
      }

      remaining--;

      if (pid !== undefined) {
        processes.push(pid);
      }
    } else {
      const index = pid === undefined ? -1 : processes.indexOf(pid);

      if (index < 0) {
        return false;
      }

      processes.splice(index, 1);
    }

    writeRecord(join(directory, `${ slot.id }.json`), { ...work, remaining, processes });

    return true;
  });
}

// Whether the slot's session still writes the work while its record holds no
// allowance, as after a checkpoint whose client stored none. workSlot takes
// nothing from such a slot, as from a spent one; this tells the two apart.
export function lacksAllowance(slot: WorkSlot): boolean {
  const work = workRecord(slot.store, slot.id);
  const owner = work.sessions.at(-1);

  return !work.released && work.generation === slot.generation && owner?.session === slot.session
    && owner.client === slot.client && work.remaining === undefined;
}
