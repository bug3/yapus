import type { RunState } from '../../../shared/afk/state/read-run-state.ts';

// Whether the time is past the run's deadline, compared strictly as the door
// compares it.
export function isPastDeadline(state: RunState, time: string): boolean {
  return Date.parse(time) > Date.parse(state.deadline);
}
