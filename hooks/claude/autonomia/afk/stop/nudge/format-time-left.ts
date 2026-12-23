import type { RunState } from '../../../../shared/afk/state/read-run-state.ts';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

// The time the run has left at the ISO time, 0 past its deadline, of the
// time it was given: Time left: 4 h 33 min of 8 h.
export function formatTimeLeft({ startedAt, deadline }: RunState, time: string): string {
  const left = Math.max(0, Date.parse(deadline) - Date.parse(time));
  const hours = Math.floor(left / HOUR_MS);
  const minutes = Math.floor((left % HOUR_MS) / MINUTE_MS);
  const total = (Date.parse(deadline) - Date.parse(startedAt)) / HOUR_MS;

  return `Time left: ${ String(hours) } h ${ String(minutes) } min of `
    + `${ String(Math.round(total * 100) / 100) } h.`;
}
