import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { hashText } from '../../../shared/files/hash-text.ts';
import { type Fields, readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { isRecord } from '../../../shared/is-record.ts';
import type { Answer, Stage } from './check-claim.ts';
import type { Finding } from './research-file.ts';

export function diveStore(runtime: string, id: string): string {
  if (!/^dive-[0-9a-f]{64}$/.test(id)) {
    throw new Error('Unknown dive id');
  }

  return join(runtime, 'contextus', id);
}

export interface Observer {
  readonly starting: () => void;
  readonly started: (thread: string) => void;
  readonly clarifying: () => void;
}

type Launch = (stage: Stage, observer: Observer) => Promise<Answer>;

function notStarted(row: Fields): boolean {
  return row.status === 'not-started' && row.thread === undefined && row.startRequested === false;
}

// Old records have no question digest. An unresolved record with the same
// source proof must be reconciled before switching model preferences.
export function pendingDive(parent: string, request: {
  readonly ids: readonly string[]; readonly proof: string; readonly scope: string;
}): string | undefined {
  const { ids, proof, scope } = request;

  return readdirSync(parent, { withFileTypes: true }).find((entry) => {
    if (!entry.isDirectory() || !/^dive-[0-9a-f]{64}$/.test(entry.name)) {
      return false;
    }

    const directory = join(parent, entry.name);
    const path = join(directory, 'state.json');
    const prior = existsSync(path) ? readRecord(path) : undefined;

    if (!ids.includes(entry.name) && (prior?.proof !== proof
      || (prior.scope !== undefined && prior.scope !== scope))) {
      return false;
    }

    return needsReconciliation(directory, prior);
  })?.name;
}

export function needsReconciliation(directory: string, prior?: Fields): boolean {
  if (prior !== undefined && prior.state !== 'completed' && prior.state !== 'failed') {
    return true;
  }

  return unresolvedStages(directory).length > 0;
}

// The stage rows that may have launched a worker with no recorded answer.
function unresolvedStages(directory: string): Fields[] {
  const stages = join(directory, 'stages');

  if (!existsSync(stages)) {
    return [];
  }

  return readdirSync(stages).filter((name) => name.endsWith('.json'))
    .map((file) => readRecord(join(stages, file)))
    .filter((row) => !notStarted(row)
      && (row.status !== 'done' || typeof row.thread !== 'string'));
}

export async function cachedStage(directory: string, stage: Stage, ask: Launch): Promise<Answer> {
  const key = hashText(JSON.stringify(stage));
  const path = join(directory, 'stages', `${ key }.json`);

  if (existsSync(path)) {
    const known = readRecord(path);

    if (known.status === 'done' && typeof known.thread === 'string') {
      return { thread: known.thread, reply: known.reply };
    }

    if (!notStarted(known)) {
      throw new Error(`Reconcile ${ stage.label } before repeating a pending operation`);
    }
  }

  const start = Date.now();
  const launch: { startRequested: boolean; thread?: string; clarified?: boolean } = {
    startRequested: false,
  };
  const record = (status: string, extra?: Fields) => {
    writeRecord(path, { label: stage.label, start, status, ...launch, ...extra });
  };
  let answer: Answer;

  record('pending');

  try {
    answer = await ask(stage, {
      starting() {
        // A missing reply cannot tell us whether the server opened the thread.
        launch.startRequested = true;
        record('starting');
      },
      started(id) {
        launch.thread = id;
        record('running');
      },
      clarifying() {
        launch.clarified = true;
        record('running');
      },
    });
  } catch (error) {
    // Retry only when we know the request was never sent.
    const status = launch.startRequested || launch.thread !== undefined
      ? 'unresolved' : 'not-started';

    record(status, { duration: Date.now() - start });

    throw error;
  }

  record('done', { ...answer, duration: Date.now() - start });

  return answer;
}

export function diveReport(directory: string): Fields {
  const saved = readRecord(join(directory, 'state.json'));
  const { project, plan, state, model, effort, detail, counts } = saved;
  const stages = join(directory, 'stages');
  const calls = existsSync(stages) ? readdirSync(stages).filter((name) => name.endsWith('.json'))
    .map((file) => {
      const row = readRecord(join(stages, file));
      const { label, start, duration, status, thread } = row;
      const absent = row.startRequested === false ? false : 'unknown';

      return {
        label, start, duration, status, launched: typeof thread === 'string' || absent,
        clarified: row.clarified === true,
      };
    }).sort((a, b) => Number(a.start) - Number(b.start)) : [];

  return {
    project, plan, state, model, effort, synthesis: saved.synthesis, counts, detail, calls,
    launches: calls.filter((call) => call.launched === true).length,
    clarifications: calls.filter((call) => call.clarified).length,
    unknownLaunches: calls.filter((call) => call.launched === 'unknown').length,
    web: 'disabled', tools: 'source snapshots only', tokens: 'not measured', cost: 'not measured',
  };
}

export function readFindings(directory: string): Finding[] {
  const { findings } = readRecord(join(directory, 'state.json'));

  if (!Array.isArray(findings) || !findings.every(isFinding)) {
    throw new Error('Missing checked research findings');
  }

  return findings;
}

function isFinding(entry: unknown): entry is Finding {
  return isRecord(entry) && typeof entry.question === 'string' && typeof entry.claim === 'string'
    && typeof entry.source === 'string' && typeof entry.evidence === 'string'
    && ['verified', 'not supported', 'undecided'].includes(String(entry.outcome));
}
