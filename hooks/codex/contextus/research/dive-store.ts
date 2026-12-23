import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { hashText } from '../../../shared/files/hash-text.ts';
import { type Fields, readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { isRecord } from '../../../shared/is-record.ts';
import type { Selection } from '../../orchestra/roles/select-worker.ts';
import type { WebAction } from '../../orchestra/worker/run-turn.ts';
import type { Answer, Stage } from './check-claim.ts';
import { hasShape } from './judge.ts';
import type { Finding, Research } from './research-file.ts';

export function diveStore(runtime: string, id: string): string {
  if (!/^dive-[0-9a-f]{64}$/.test(id)) {
    throw new Error('Unknown dive id');
  }

  return join(runtime, 'contextus', id);
}

// The second provider can see only an exact public question admitted to this session's
// web lane in the same checkout. Keep the digest rather than a second copy of the text.
export function publicQuestion(initial: string, question: string): string {
  return hashText(JSON.stringify([initial, question]));
}

export function hasPublicQuestion(runtime: string, initial: string, question: string): boolean {
  const parent = join(runtime, 'contextus');
  const key = publicQuestion(initial, question);

  return existsSync(parent) && readdirSync(parent, { withFileTypes: true }).some((entry) => {
    if (!entry.isDirectory() || !/^dive-[0-9a-f]{64}$/u.test(entry.name)) {
      return false;
    }

    const path = join(parent, entry.name, 'state.json');
    const record = existsSync(path) ? readRecord(path) : undefined;

    return record?.id === entry.name
      && (record.state === 'running' || record.state === 'completed')
      && Array.isArray(record.publicQuestions) && record.publicQuestions.includes(key);
  });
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

// Why a dive refuses a new start: what each unresolved stage recorded, else its own state.
export function unresolvedDetail(directory: string): string {
  const path = join(directory, 'state.json');
  const state = existsSync(path) ? readRecord(path).state : undefined;
  const stages = unresolvedStages(directory).sort((a, b) => Number(a.start) - Number(b.start))
    .map(stageFact);
  const facts = stages.length > 0 ? stages.join('; ')
    : `Its research has no recorded end (state ${ String(state) })`;

  return `Unresolved dive. ${ facts }. A worker may have run, so Yapus starts no stage again. `
    + 'Check the workers with contextus:dive-report';
}

function stageFact(row: Fields): string {
  const label = typeof row.label === 'string' ? row.label : 'An unlabelled stage';

  if (typeof row.thread === 'string') {
    return `${ label } ran in thread ${ row.thread } with no answer`;
  }

  return row.startRequested === true ? `${ label } sent its start with no thread`
    : `${ label } left no record of its start (${ String(row.status) })`;
}

// The stage rows that may have launched a worker with no recorded answer.
function unresolvedStages(directory: string): Fields[] {
  return stageRecords(directory).filter((row) => !notStarted(row)
    && (row.status !== 'done' || typeof row.thread !== 'string'));
}

function stageRecords(directory: string): Fields[] {
  const stages = join(directory, 'stages');

  if (!existsSync(stages)) {
    return [];
  }

  return readdirSync(stages).filter((name) => name.endsWith('.json'))
    .map((file) => readRecord(join(stages, file)));
}

function observed(action: unknown): action is WebAction {
  return isRecord(action) && ((action.kind === 'open' && typeof action.url === 'string'
    && action.url.trim() !== '')
    || (action.kind === 'search' && typeof action.query === 'string'
      && action.query.trim() !== ''));
}

function webUsage(saved: Fields, stages: readonly Fields[]): Research['web'] {
  if (stages.some((row) => Array.isArray(row.actions) && row.actions.some(observed))) {
    return 'used';
  }

  return saved.web !== undefined || (Array.isArray(saved.groups) && saved.groups.includes('web'))
    ? 'requested' : 'not used';
}

export async function cachedStage(
  directory: string, stage: Stage & { readonly selection?: Selection }, ask: Launch,
): Promise<Answer> {
  // The dive id already binds the selection. Keep the stage key for partial retries.
  const { selection, ...question } = stage;
  const key = hashText(JSON.stringify(question));
  const path = join(directory, 'stages', `${ key }.json`);

  if (existsSync(path)) {
    const known = readRecord(path);

    if (known.status === 'done' && typeof known.thread === 'string') {
      return { thread: known.thread, reply: known.reply,
        ...Array.isArray(known.actions) ? { actions: known.actions.filter(observed) } : {} };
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
    writeRecord(path, { label: stage.label, selection, start, status, ...launch, ...extra });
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

  // A finished reply is a resolved launch, whatever its shape; the report counts it apart.
  record('done', {
    ...answer, duration: Date.now() - start,
    ...hasShape(stage.mode, answer.reply) ? {} : { malformed: true },
  });

  return answer;
}

function reportedTools(groups: unknown, web: Research['web']): string {
  if (Array.isArray(groups) && groups.every((group) => group === 'web')) {
    return web === 'used' ? 'web search only' : 'none';
  }

  return web === 'used' ? 'source snapshots and web search' : 'source snapshots only';
}

export function diveReport(directory: string): Fields {
  const saved = readRecord(join(directory, 'state.json'));
  const { project, plan, state, model, effort, detail, counts } = saved;
  const stages = stageRecords(directory);
  const web = webUsage(saved, stages);
  const calls = stages.map((row) => {
    const { label, selection, start, duration, status, thread } = row;
    const absent = row.startRequested === false ? false : 'unknown';

    return {
      label, selection, start, duration, status, launched: typeof thread === 'string' || absent,
      clarified: row.clarified === true, malformed: row.malformed === true,
    };
  }).sort((a, b) => Number(a.start) - Number(b.start));

  return {
    project, plan, state, model, effort, synthesis: saved.synthesis, counts, detail, calls,
    launches: calls.filter((call) => call.launched === true).length,
    clarifications: calls.filter((call) => call.clarified).length,
    unknownLaunches: calls.filter((call) => call.launched === 'unknown').length,
    malformedReplies: calls.filter((call) => call.malformed).length,
    web, webSelection: saved.web,
    tools: reportedTools(saved.groups, web),
    tokens: 'not measured', cost: 'not measured',
  };
}

export function readFindings(directory: string): Research {
  const saved = readRecord(join(directory, 'state.json'));
  const { findings } = saved;

  if (!Array.isArray(findings) || !findings.every(isFinding)) {
    throw new Error('Missing checked research findings');
  }

  return { findings, web: webUsage(saved, stageRecords(directory)) };
}

function isFinding(entry: unknown): entry is Finding {
  return isRecord(entry) && typeof entry.question === 'string' && typeof entry.claim === 'string'
    && typeof entry.source === 'string' && typeof entry.evidence === 'string'
    && ['verified', 'not supported', 'undecided'].includes(String(entry.outcome));
}
