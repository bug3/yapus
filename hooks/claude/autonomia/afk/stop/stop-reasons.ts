import { DECISION_ORDER_STEPS } from '../door/door-reasons.ts';
import { getNumberWord } from '../report/get-number-word.ts';
import type { Wait } from '../../../../shared/afk/read-wait.ts';
import { toOneLine } from '../../../shared/afk/report/format-code.ts';
import type { EndReason } from '../../../shared/afk/state/read-run-state.ts';

// An end the Stop hook makes; off comes from /afk off and /afk undo alone.
export type StopEndReason = Exclude<EndReason, 'off'>;

// The reasons the stop hook gives the run's model when it blocks a stop:
// the run goes on with the finish check's lines, while another finish
// check runs, with the run's direction facts or with plan rows ready that
// nobody builds, or the run has ended, or its time limit has passed while a
// background subagent works, and the turn ends with the report's head.
export const stopReasons = {
  direction: (time: string, lines: readonly string[]): string => [
    `the afk run's direction check at ${ time }, every 30 minutes: compare where the run stands `
      + 'with the goals of the handover in finish.json.',
    ...lines,
    'Answer with one direction row now: `record direction --stand "<where the run stands '
      + 'against each goal>" --spent "<the minutes since your last row, or since the handover, '
      + 'on each goal and on what>" --drift "<the drift, or none>" --next "<what changes next>" '
      + '--previous "<whether the change your last row promised happened>"`, leaving out '
      + '--previous for the first row, then go on with the work.',
  ].join('\n'),
  ready: (kind: 'master' | 'slices', labels: readonly string[]): string => 'the afk run goes '
    + `on: these ${ kind === 'master' ? 'parts' : 'slices' } of the plan are ready and nobody `
    + `builds them: ${ labels.join(', ') }. Start each now, in the background and in one `
    + 'message, or record with `record decide` why one waits; the Stop hook names each row once.',
  goOn: 'the afk run goes on: an item of the finish list fails that is neither asked nor held.',
  refused: (cause: string): string => 'the afk run goes on, and the finish check refuses '
    + `finish.json: ${ cause }.`,
  reviewLimit: (id: string, reviews: number): string => `${ id } has had `
    + `${ getNumberWord(reviews) } reviews past the launch limit, and the run has no more for it, `
    + 'whatever its line says: record with `record revise` a command check that tests the same '
    + 'thing or, when no command can, repair what the last REWORK names and ask on the item with '
    + '`record ask`.',
  approach: (stops: number): string => `${ String(stops) } stops in a row changed neither the `
    + 'tree nor the finish results; record with `record decide` the other approach you take now.',
  busy: 'the afk run goes on, and a finish check of the run is still running. End your turn '
    + 'again once that check has ended; the Stop hook then runs the finish check.',
  work: 'Nobody will answer a question now: take the first step of the run text\'s decision '
    + `order that answers it (${ DECISION_ORDER_STEPS }), record a decision you take with `
    + '`record decide` and go on. A failed check is work to repair; in the three cases of the '
    + 'decision order that need the person, use `record ask` on its items instead, and the stop '
    + 'passes once every item that does not pass is asked or held. Run the finish check of the '
    + 'run text as your next step, then repair what it shows.',
  crashed: (cause: string): string => `the afk stop hook crashed: ${ cause }. The run goes on: `
    + 'run the finish check of the run text as your next step and go on with the work.',
  ended: (head: string): string => 'the afk run has ended and its report is written. End your '
    + `turn now with this head as your last message:\n\n${ head }`,
  waiting: (head: string): string => 'the afk run\'s time limit has passed and its report is '
    + 'written; the run ends at the first stop with no background subagent running. End your '
    + `turn now with this head as your last message:\n\n${ head }`,
  unreported: (cause: string): string => 'the afk run has ended, but its report cannot be '
    + `written: ${ cause }. End your turn now and name that cause in your last message.`,
};

// The line the person sees once on screen when the Stop hook ends the run,
// beside the block that gives the model the head or the cause.
export function getEndNotice(endReason: StopEndReason): string {
  return `The /afk run has ended (${ getEndWords(endReason) }); this session is no longer in `
    + 'afk mode.';
}

// The lines the person sees on screen at each stop the run waits at: since
// when, by the machine's clock, the finish check's counts, each question with
// the items it holds, and what ends the wait.
export function getWaitNotice({ since, passed, held, total, asks }: Wait): string {
  const clock = new Date(since)
    .toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const counts = `${ String(passed) } of ${ String(total) } checks pass${
    held === 0 ? '' : `, ${ String(held) } held` }`;

  return [
    `AFK is waiting for you since ${ clock }. ${ counts }.`,
    ...asks.map(({ items, question }) => `${ items.join(', ') }: ${ toOneLine(question) }`),
    'Type an answer to go on, or /afk off to end the run.',
  ].join('\n');
}

// The line the person sees on screen beside the direction facts: the finish
// check's counts, then the plan's, when the run has a plan.
export function getDirectionNotice(
  time: string,
  counts: string,
  plan: string | undefined,
): string {
  return `afk direction check at ${ time }: ${ counts }${
    plan === undefined ? '' : `; ${ plan }` }.`;
}

// How the person reads each end the Stop hook makes.
function getEndWords(endReason: StopEndReason): string {
  switch (endReason) {
    case 'finished':
      return 'finished';
    case 'held':
      return 'held';
    case 'time-limit':
      return 'time limit';
  }
}
