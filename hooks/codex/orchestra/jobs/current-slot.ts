import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { listWork } from '../../../shared/history/work-record.ts';
import type { WorkSlot } from '../../../shared/history/work-slot.ts';
import { machineStore } from '../../../shared/store/layout/machine-store.ts';
import type { Invocation } from '../register.ts';

export function currentSlot(request: Invocation): WorkSlot | undefined {
  const { session, initial, env, args } = request;
  const identity = projectIdentity(initial, env);
  const store = { base: machineStore(env.HOME ?? ''), project: identity.id };
  const candidates = listWork(store).filter((work) => {
    const owner = work.sessions.at(-1);

    return owner?.session === session && owner.client === 'codex' && !work.released;
  });
  const matches = candidates.filter((work) => args.work === undefined || args.work === work.id);
  const [match] = matches;

  if (candidates.length === 0 && args.work === undefined) {
    return undefined;
  }

  if (match === undefined || matches.length !== 1 || match.stamp.worktree !== identity.directory) {
    throw new Error('Select one owned work id in its original worktree');
  }

  if (match.remaining === undefined) {
    throw new Error('Unknown inherited launch budget. Verify the source before delegation');
  }

  return { store, id: match.id, generation: match.generation, client: 'codex', session };
}
