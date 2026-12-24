import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUN_FILES } from '../../../../shared/afk/get-run-directory.ts';
import { readWait } from '../../../../shared/afk/read-wait.ts';
import { type Fields, readRecord } from '../../../../shared/files/read-record.ts';
import { writeRecord } from '../../../../shared/files/write-record.ts';
import { parseLines } from '../../../../shared/handoff/session-log.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { isOrphaned, type Job } from '../../../orchestra/jobs/ledger.ts';
import { FINISH_ITEM } from '../../../orchestra/review/read-finish-review.ts';
import type { Hook } from '../../../session/read-hook.ts';
import { programEnv } from '../afk-places.ts';
import type { SessionRun } from '../read-session-run.ts';
import { runProgram } from '../run-program.ts';

const DIRECTION
  = /^- Direction review (D\d+), asked for .*: launch orchestra:diff-reviewer .*$/gmu;
const REVIEW = /\n(F[1-9]\d*) (?:unjudged: [^\n]*|asked(?=\n|$))/gu;
const REWORK = /; repair what it names, then judge it again with record judge F[1-9]\d*/gu;
const QUESTION = 'Which command can check the review items, or what should remain for you?';
const RECORD_LIMIT_MS = 10000;
// The tree stamp and git diff can each take a minute.
const PREPARE_LIMIT_MS = 150000;
const OFFERS = 'review-offers.json';

interface Run {
  readonly stateDir: string;
  readonly state: SessionRun;
  readonly jobs: readonly Job[];
  readonly syncFailure: string | undefined;
}

interface Candidate {
  readonly id: string;
  readonly outcome: 'unjudged' | 'asked' | 'rework';
}

// A command's output can also contain the words of a review request.
// Only the results written by the check can make an item wait.
function candidates(runDirectory: string, isWaiting: boolean): Candidate[] {
  const { items } = readRecord(join(runDirectory, RUN_FILES.results));

  if (!Array.isArray(items)) {
    return [];
  }

  const rows = parseLines(readFileSync(join(runDirectory, RUN_FILES.record), 'utf8'));

  return items.flatMap((entry: unknown): Candidate[] => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !FINISH_ITEM.test(entry.id)) {
      return [];
    }

    const { id, outcome, askedFrom } = entry;

    if (outcome === 'unjudged' || askedFrom === 'unjudged') {
      return [{ id, outcome: isWaiting || outcome === 'asked' ? 'asked' : 'unjudged' }];
    }

    // An ask made after REWORK still stands. An earlier one must not hide
    // the findings the reviewer just returned on the changed work.
    const last = rows.findLast((row) => (row.kind === 'verdict' && row.item === id)
      || (row.kind === 'ask' && Array.isArray(row.items) && row.items.includes(id)));

    return askedFrom === 'fail' && last?.verdict === 'REWORK' ? [{ id, outcome: 'rework' }] : [];
  });
}

function prepare(hook: Hook, run: Run, id: string):
  { readonly hash: string } | { readonly failure: string } {
  const judge = runProgram('verdict/codex', [run.stateDir, hook.session], {
    stdin: JSON.stringify({ runId: run.state.runId, prepare: id }),
    env: programEnv(hook.env, hook.initial), limitMs: PREPARE_LIMIT_MS,
  });

  if (judge.kind !== 'exited' || judge.status !== 0) {
    const cause = judge.kind === 'exited' ? judge.stderr.trim() : judge.kind;

    return { failure: `Could not prepare ${ id }: ${ cause }` };
  }

  const reply: unknown = JSON.parse(judge.stdout);

  if (isRecord(reply) && typeof reply.hash === 'string') {
    return { hash: reply.hash };
  }

  return { failure: isRecord(reply) && typeof reply.failure === 'string'
    ? reply.failure : `The preparation of ${ id } returned no hash` };
}

// Only Stop's own offers spend a chance to start. A manual judge can
// supply the same patch without ever having given the agent that chance.
function review(
  hook: Hook, run: Run, candidate: Candidate & { readonly offers: Map<string, unknown> },
): string | undefined {
  const { id, outcome, offers } = candidate;
  const previous = offers.get(id);

  offers.delete(id);

  if (outcome === 'rework') {
    return 'fail: the review asks for rework. Repair the findings before the next Stop.';
  }

  const prepared = run.syncFailure === undefined ? prepare(hook, run, id)
    : { failure: run.syncFailure };
  let cause: string;

  if ('failure' in prepared) {
    cause = prepared.failure;
    offers.set(id, cause);

    if (previous !== cause) {
      return cause;
    }
  } else {
    const key = `${ id }:${ prepared.hash }`;
    const job = run.jobs.find(({ review: bound }) => bound?.runId === run.state.runId
      && bound.item === id && bound.hash === prepared.hash);

    if (job === undefined && !offers.has(key)) {
      offers.set(key, true);

      return 'Use mcp__yapus_orchestra__start with role "diff-reviewer", '
        + `finishItem: "${ id }" and criteria "Review ${ id }". Poll result by job id.`;
    }

    if (job === undefined) {
      cause = 'The review did not start';
    } else if (job.state === 'reserved' || job.state === 'running') {
      if (!isOrphaned(job)) {
        return `Read mcp__yapus_orchestra__result for job ${ job.id }.`;
      }

      cause = 'The Orchestra controller exited before returning a verdict';
    } else {
      cause = job.state === 'completed' ? 'The review produced no verdict'
        : `The review job ended in state ${ job.state }`;
    }
  }

  // An ask of Stop's own is recorded again when its cause has changed, so
  // the report never gives an earlier cause. An ask it did not record stays.
  const asked = `${ id }:asked`;

  if (outcome === 'asked' && (!offers.has(asked) || offers.get(asked) === cause)) {
    return undefined;
  }

  const ask = runProgram('record', [
    run.stateDir, hook.session, 'ask', id, '--question', QUESTION, '--reason', cause,
  ], { stdin: '', env: programEnv(hook.env, hook.initial), limitMs: RECORD_LIMIT_MS });

  if (ask.kind !== 'exited' || ask.status !== 0) {
    return `Could not record the question on ${ id }. Check the run record and resume the run.`;
  }

  offers.set(asked, cause);

  return `${ cause }. Asked: ${ QUESTION }`;
}

// A live ask can turn the entire Stop into a wait notice, even when the
// item's diff has changed. A new offer must reach the main agent then too.
export function skipJudges(answer: Fields, hook: Hook, run: Run): Fields {
  const { runDirectory } = run.state;
  const isWaiting = answer.reason === undefined && readWait(runDirectory) !== undefined;
  const reason = typeof answer.reason === 'string'
    ? answer.reason.replace(DIRECTION, '- Direction review $1 skipped on Codex.')
      .replace(REWORK, '. Repair the findings before the next Stop') : '';

  if (!isWaiting && reason.search(REVIEW) < 0) {
    return reason === '' ? answer : { ...answer, reason };
  }

  const items = candidates(runDirectory, isWaiting);

  if (items.length === 0) {
    return isWaiting ? answer : { ...answer, reason };
  }

  const path = join(runDirectory, OFFERS);
  const offers = new Map(Object.entries(existsSync(path) ? readRecord(path) : {}));
  const replies = new Map(items.map(({ id, outcome }) => {
    const text = review(hook, run, { id, outcome, offers });
    const prefix = outcome === 'rework' ? '' : 'unjudged: ';

    return [id, text === undefined ? undefined : `${ id } ${ prefix }${ text }`];
  }));

  writeRecord(path, Object.fromEntries(offers));

  if (isWaiting) {
    const lines = [...replies.values()].filter((text) => text !== undefined);

    return lines.length === 0 ? answer : { decision: 'block', reason: lines.join('\n') };
  }

  return {
    ...answer,
    reason: reason.replace(REVIEW, (line: string, id: string) => {
      const text = replies.get(id);

      return text === undefined ? line : `\n${ text }`;
    }),
  };
}
