import { claimWork, workRecord } from '../../../../hooks/shared/history/work-record.ts';

const [, , BASE = '', PROJECT = '', ID = '', SESSION = ''] = process.argv;
const store = { base: BASE, project: PROJECT };
const { stamp } = workRecord(store, ID);
const owner = claimWork(store, { id: ID, generation: 1 }, {
  session: { session: SESSION, client: 'codex' }, stamp,
});

process.stdout.write(owner === undefined ? 'read-only' : 'owner');
