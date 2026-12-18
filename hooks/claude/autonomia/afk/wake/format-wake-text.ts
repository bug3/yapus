// Opens the wake text, so a reader of the transcript tells the run's own wake
// from a line the person typed.
const WAKE_MARKER = 'afk wake:';
const FRACTION_OF_SECOND = /\.\d+Z$/u;

// The text that wakes the afk run's session after a turn an API error ended
// at the ISO time failedAt, which it gives without milliseconds; the model
// reads it as the hook's output.
export function formatWakeText(failedAt: string): string {
  const time = failedAt.replace(FRACTION_OF_SECOND, 'Z');

  return `${ WAKE_MARKER } the afk run's last turn ended on an API error at ${ time }. The run `
    + 'goes on: run the finish check of the run text as your next step and go on with the work.';
}
