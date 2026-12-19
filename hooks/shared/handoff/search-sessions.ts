import { realpathSync } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
import type { DecisionRecordRow } from '../decisions/decision-row-kinds.ts';
import { readDecisionRows } from '../decisions/read-decision-rows.ts';
import { runGit } from '../git/run-git.ts';
import { projectIdentity, type Project } from '../history/project-identity.ts';
import { listWork, type Session, type Work } from '../history/work-record.ts';
import { getConfigDirectory } from '../state/get-config-directory.ts';
import { machineRoot, machineStore } from '../store/layout/machine-store.ts';
import { entryDigest, logs, type Entry, type SessionLog } from './session-log.ts';

export interface Query {
  readonly client?: Session['client'];
  readonly id?: string;
  readonly query?: string;
  readonly task?: string;
  readonly exclude?: Session;
  readonly now?: number;
}

export interface Candidate extends Session {
  readonly time: string;
  readonly quote: string;
  readonly line?: number;
  readonly root: string;
  readonly work?: Work;
  readonly score: number;
}

const SKIP = /^(?:claude|codex|code|geçen|geçenlerde|gecen|hafta|dün|bugün|devam|edelim|et|oturum\w*|çalış\w*|son|ile|bir|the|from|resume|session|continue|last|week|yesterday)$/u;
const DAY = 86400000;

function tokens(text: string): string[] {
  return (text.normalize('NFC').toLocaleLowerCase('tr').match(/[\p{L}\d]+/gu) ?? [])
    .filter((word) => word.length > 2 && !SKIP.test(word))
    .map((word) => word.replaceAll('ğ', 'k').slice(0, 7));
}

function ageLimit(text: string): number {
  if (/dün|yesterday/iu.test(text)) {
    return DAY * 2;
  }

  return /geçen hafta|last week/iu.test(text) ? DAY * 14 : Infinity;
}

export function excerpt(text: string): string {
  const line = text.split('\n').find((part) => part.trim() !== '') ?? '';

  if (/password|secret|token|api[_ -]?key|credential|bearer |private key|sk-[a-z\d]{12}/iu
    .test(line)) {
    return '[sensitive entry omitted]';
  }

  return line.replaceAll(/[<>\p{Cc}]/gu, ' ').trim().slice(0, 160);
}

// The session a decision row names: a Codex row prefixes the thread id.
export function decisionSession({ client, session }: Session): string {
  return client === 'codex' ? `codex-${ session }` : session;
}

// The decision rows each client wrote to its own store: Claude Code under its
// configuration directory, as its record hook writes them, Codex under HOME.
// One active shared store is both, and is read once.
export function decisionRows(
  env: NodeJS.ProcessEnv,
  clients: readonly Session['client'][],
): DecisionRecordRow[] {
  const home = env.HOME ?? '';
  const config = getConfigDirectory(env);
  const stores = clients.flatMap((client) => {
    if (client === 'codex') {
      return [machineRoot(home)];
    }

    // A relative directory would resolve against the working directory.
    return config === undefined || !isAbsolute(config) ? [] : [machineRoot(home, config)];
  });

  return [...new Set(stores)].flatMap((store) => readDecisionRows(join(store, 'decisions')).rows);
}

export interface ClientRows {
  readonly client: Session['client'];
  readonly rows: readonly DecisionRecordRow[];
}

// The rows of each client's store, read apart, since ids count per store.
export function clientRows(
  env: NodeJS.ProcessEnv,
  clients: readonly Session['client'][],
): ClientRows[] {
  return [...new Set(clients)].map((client) => ({ client, rows: decisionRows(env, [client]) }));
}

export interface WorkDecisions {
  readonly rows: readonly DecisionRecordRow[];
  readonly ambiguous: readonly string[];
}

// An id of a work names the row one of its sessions wrote in its own client's
// store, with that store's corrections of it. The work keeps its ids but not
// the session that named each, so an id that sessions of both clients wrote
// stays unresolved.
export function workDecisions(work: Work, stores: readonly ClientRows[]): WorkDecisions {
  const ids = work.point.decisions;
  const named = stores.map(({ client, rows }) => {
    const keys = work.sessions.filter((ref) => ref.client === client).map(decisionSession);

    return { rows, own: rows.filter((row) => ids.includes(row.id) && keys.includes(row.session)) };
  });
  const ambiguous = ids.filter((id) =>
    named.filter(({ own }) => own.some((row) => row.id === id)).length > 1);

  return {
    ambiguous,
    rows: named.flatMap(({ rows, own }) => {
      const resolved = own.map(({ id }) => id).filter((id) => !ambiguous.includes(id));

      return rows.filter((row) => (own.includes(row) && resolved.includes(row.id))
        || (row.kind === 'correction' && resolved.includes(row.corrects ?? '')));
    }),
  };
}

function roots(project: Project, env: NodeJS.ProcessEnv): string[] {
  if (!project.git) {
    return [project.directory];
  }

  const listing = runGit(['worktree', 'list', '--porcelain', '-z'], project.directory, env);
  const candidates = listing.stdout.split('\0').filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length));

  return [...new Set([project.directory, ...candidates.filter((path) => {
    try {
      return realpathSync(path) === path && projectIdentity(path, env).id === project.id;
    } catch {
      return false;
    }
  })])];
}

// A Claude Code session opened in a subdirectory logs under it, and each of
// its decision rows names that directory as its project. Such a directory is
// read when its top level is a worktree of the project; no walk finds it.
function recordedRoots(
  worktrees: readonly string[],
  rows: readonly DecisionRecordRow[],
  env: NodeJS.ProcessEnv,
): string[] {
  const inside = [...new Set(rows.map((row) => row.project))].filter((path) =>
    !worktrees.includes(path) && worktrees.some((root) => path.startsWith(`${ root }${ sep }`)));

  return inside.filter((path) => {
    try {
      return realpathSync(path) === path
        && worktrees.includes(projectIdentity(path, env).directory);
    } catch {
      return false;
    }
  });
}

// Every directory a session of the project logs in: its worktrees and the
// subdirectories its decision rows record.
export function projectRoots(
  project: Project,
  rows: readonly DecisionRecordRow[],
  env: NodeJS.ProcessEnv,
): string[] {
  const worktrees = roots(project, env);

  return [...worktrees, ...recordedRoots(worktrees, rows, env)];
}

export function searchSessions(cwd: string, filter: Query, env: NodeJS.ProcessEnv): Candidate[] {
  const project = projectIdentity(cwd, env);
  const stores = clientRows(env, ['claude', 'codex']);
  const dirs = projectRoots(project, stores.flatMap(({ rows }) => rows), env);
  const work = listWork({ base: machineStore(env.HOME ?? ''), project: project.id });
  const local = stores.map(({ client, rows }) => ({
    client, rows: rows.filter((row) => dirs.includes(row.project)),
  }));
  const found = dirs.flatMap(logs).filter((log) => matches(log, filter));
  const words = [...new Set(tokens(filter.query ?? ''))];
  const cutoff = (filter.now ?? Date.now()) - ageLimit(filter.query ?? '');

  if (filter.id === undefined && words.length === 0) {
    return [];
  }

  const matched = found.flatMap((log) => {
    const same = work.filter((record) => record.sessions.some((ref) =>
      ref.client === log.client && ref.session === log.session));
    const key = decisionSession(log);
    const relevant = same.length === 0 ? [undefined] : same;

    return relevant.flatMap((record) => {
      const lines = taskPrompts(log, record);
      const choices = (record === undefined
        ? local.flatMap(({ rows }) => rows.filter((row) => row.session === key))
        : workDecisions(record, local).rows).map((row) => 'choice' in row ? row.choice : '');
      const context = record === undefined
        ? log.records.map((row) => [row.plan, row.file].join(' '))
        : [record.point.task, record.point.summary, record.point.plan, record.point.next];
      const extra = [...choices, ...context];
      const candidates = lines.map((line) => candidate(log, line, {
        words, extra: extra.join(' '), ...record === undefined ? {} : { record },
      })).filter((match) => Date.parse(match.time) >= cutoff
        && (filter.id !== undefined || match.score > 0));

      return candidates.sort(compare).slice(0, 1);
    });
  });

  refuseAmbiguousTask(filter.task, matched);

  return matched.filter(({ work: record }) => filter.task === undefined
    || record?.point.task === filter.task).sort(compare).slice(0, 5);
}

// The choices show a task cut or redacted, so a person may type what they
// saw. The full task decides first; only when no work has it, a name that is
// the displayed task of more than one work selects none of them.
function refuseAmbiguousTask(task: string | undefined, matched: readonly Candidate[]): void {
  const works = matched.flatMap(({ work }) => work === undefined ? [] : [work]);
  const full = works.filter(({ point }) => point.task === task);
  const named = full.length > 0 ? full
    : works.filter(({ point }) => excerpt(point.task) === task);
  const ids = [...new Set(named.map(({ id }) => id))].sort();

  if (ids.length > 1) {
    throw new Error(`Ambiguous task. It matches works ${ ids.join(', ') }; a task name cannot `
      + 'select one of them, and no claim or show selects a work by its id yet');
  }
}

function taskPrompts(log: SessionLog, work?: Work): Entry[] {
  const prompts = log.records.filter((row) => typeof row.prompt === 'string');

  if (work === undefined) {
    return prompts;
  }

  const references = work.point.references ?? [work.point.source];
  const anchor = references.find((ref) =>
    ref.client === log.client && ref.session === log.session);

  if (anchor === undefined) {
    // A claim links the task but does not establish which prompt describes it.
    const [first] = prompts;

    return first === undefined ? [] : [{ time: first.time, line: 0, prompt: '' }];
  }

  return prompts.filter((row) => anchor.line === row.line
    && (anchor.digest === undefined || entryDigest(row) === anchor.digest));
}

function matches(log: SessionLog, filter: Query): boolean {
  return (filter.client === undefined || filter.client === log.client)
    && (filter.id === undefined || filter.id === log.session)
    && (filter.exclude?.session !== log.session || filter.exclude.client !== log.client);
}

function candidate(log: SessionLog, entry: Entry, input: {
  readonly words: readonly string[];
  readonly extra: string;
  readonly record?: Work;
}): Candidate {
  const prompt = String(entry.prompt);
  const bag = tokens(`${ prompt } ${ input.extra }`);
  const score = input.words.filter((word) => bag.includes(word)).length;

  return {
    root: log.root, session: log.session, client: log.client,
    time: entry.time, quote: excerpt(prompt), score, ...entry.line > 0 ? { line: entry.line } : {},
    ...input.record === undefined ? {} : { work: input.record },
  };
}

function compare(a: Candidate, b: Candidate): number {
  return b.score === a.score ? b.time.localeCompare(a.time) : b.score - a.score;
}
