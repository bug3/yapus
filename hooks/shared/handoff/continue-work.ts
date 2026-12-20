import { existsSync, globSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { activeRun } from '../afk/active-run.ts';
import { readRecord } from '../files/read-record.ts';
import { type Project, projectIdentity } from '../history/project-identity.ts';
import { treeStamp } from '../history/tree-stamp.ts';
import {
  type Checkpoint, claimWork, listWork, openWork, type Session, type Store, updateWork, type Work,
  workRecord,
} from '../history/work-record.ts';
import { getPlanFile } from '../plan-link/get-plan-file.ts';
import { machineStore, userData } from '../store/layout/machine-store.ts';
import { describeSession } from './describe-session.ts';
import {
  decisionRows, decisionSession, projectRoots, type Query, searchSessions,
} from './search-sessions.ts';
import { entryDigest, logs } from './session-log.ts';

// A release surrenders the task in full, so its last writer takes it back
// only through another session's claim and release.
const RELEASED_HERE = 'This session released the task. Another session must claim and '
  + 'release it before this session can claim it back';
const CHANGED = 'The plan changed. Reconcile before taking ownership';

interface Budget {
  readonly remaining?: number;
  readonly evidence?: { readonly command: string; readonly tree: string; readonly exit: number };
}

type Ownership = (update: (budget: Budget) => string) => string;

export interface Current extends Session, Budget {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly withOwnership?: Ownership;
  readonly beforeClaim?: (next: Work) => void;
}

// The plan.md of the plan under the root, when it lies there as itself.
function planPath(root: string, plan: string): string | undefined {
  const path = join(root, '.yapus/plans', plan, 'plan.md');

  return getPlanFile(root, path)?.plan === plan && existsSync(path) && realpathSync(path) === path
    ? path : undefined;
}

function fileDigest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function planSignature(root: string, plan?: string): string | undefined {
  if (plan === undefined) {
    return undefined;
  }

  const path = planPath(root, plan);

  if (path === undefined) {
    throw new Error('Missing or moved plan. Verify the checkpoint');
  }

  return fileDigest(path);
}

export function continueWork(current: Current, args: readonly string[]): string {
  const [operation, key, ...rest] = args;
  const { cwd, env, session, client } = current;
  const withOwnership: Ownership = current.withOwnership ?? ((update) => update(current));
  const project = projectIdentity(cwd, env);
  const store = { base: machineStore(env.HOME ?? ''), project: project.id };
  const target = { client, session };

  if (operation === 'search' || operation === 'show' || operation === 'claim') {
    const query = select(key, rest, { isSearch: operation === 'search', exclude: target });
    const text = describeSession(cwd, query, env);

    if (text === undefined) {
      throw new Error('No matching Yapus session. Check local history for this project only');
    }

    if (operation !== 'claim') {
      return text;
    }

    const found = searchSessions(cwd, query, env);
    const work = found[0]?.work;

    if (found.length !== 1 || work === undefined) {
      throw new Error('Select exactly one checkpoint and task before taking ownership');
    }

    const stamp = treeStamp(project, env);
    // The plan is looked for in every root the search reads. A later session
    // opened in a subdirectory that no decision row records signs its plan
    // under no such root, so a claim from elsewhere refuses a work the search
    // shows; a record of that root is the person's decision.
    const recorded = projectRoots(project, decisionRows(env, ['claude', 'codex']), env);
    const roots = [...new Set([project.primary, project.directory, cwd, ...recorded])];
    const plan = signedPlan(planRoots(roots, work, project.primary), work.point);

    const claimed = claimWork(store, work, {
      session: target, stamp, beforeClaim(next) {
        if (client === 'codex') {
          checkRuns(current, project.id);

          if (listWork(store).some((prior) => {
            const owner = prior.sessions.at(-1);

            return !prior.released && prior.generation > 1
              && owner?.client === client && owner.session === session;
          })) {
            throw new Error('Release the inherited task before claiming another task');
          }
        }

        current.beforeClaim?.(next);
      },
    });

    if (claimed === undefined && isReleasedBy(work, target)) {
      throw new Error(RELEASED_HERE);
    }

    if (claimed === undefined) {
      throw new Error('Read only. Another writer, branch or worktree still owns this task');
    }

    return JSON.stringify({
      work: claimed.id, generation: claimed.generation, retest: stamp.digest !== work.stamp.digest
        || work.point.check?.exit !== 0, remaining: claimed.remaining ?? 'unknown',
      ...plan === undefined ? {} : { plan },
    });
  }

  if (operation === 'release' && key !== undefined && rest.length === 1) {
    const expected = { ...target, id: key, generation: Number(rest[0]) };

    return withOwnership(({ remaining: allowance }) => {
      const prior = workRecord(store, key);
      const remaining = prior.remaining !== undefined && allowance !== undefined
        ? { remaining: Math.min(prior.remaining, allowance) } : {};

      if (!updateWork(store, expected, { released: true, ...remaining })) {
        throw new Error('Cannot release an active or superseded writer');
      }

      return 'Released. A new session can now claim this task.';
    });
  }

  if (operation === 'checkpoint' && key !== undefined) {
    return checkpoint(current, store, { task: key, args: rest, project, withOwnership });
  }

  throw new Error('Use search, show, checkpoint, release or claim with a source and task');
}

// Codex marks the common Git directory. Claude records a run under the
// profile and installation that opened it, including in a sibling worktree.
function checkRuns({ cwd, env }: Current, project: string): void {
  if (activeRun(cwd, env)) {
    throw new Error('Stop the Codex AFK run in this repository before claiming the task');
  }

  const state = join(userData(env.HOME ?? ''), 'state', 'claude');

  for (const path of globSync('*/*/sessions/*/autonomia/afk.json', { cwd: state })) {
    const run = readRecord(join(state, path));
    const root = run.workRoot ?? run.projectRoot;

    if (run.endedAt === undefined && (typeof root !== 'string' || !existsSync(root)
      || projectIdentity(root, env).id === project)) {
      throw new Error('Reconcile or stop the Claude AFK run before claiming the task');
    }
  }
}

function isReleasedBy(work: Work, { client, session }: Session): boolean {
  const last = work.sessions.at(-1);

  return work.released && last?.client === client && last.session === session;
}

function select(
  client: string | undefined,
  args: readonly string[],
  { isSearch, exclude }: { isSearch: boolean; exclude: Session },
): Query {
  if ((client !== 'claude' && client !== 'codex') || args[0] === undefined) {
    throw new Error('Give claude or codex and the exact session id or a description');
  }

  return isSearch ? { client, query: args.join(' '), exclude }
    : { client, id: args[0], exclude, ...args[1] === undefined ? {} : { task: args[1] } };
}

// Claude Code links a plan under the directory its session logs in, Codex
// under the primary checkout, where it logs too: the plan lies under the root
// of the log of a work's session that linked its plan.md, the latest first.
function planRoots(roots: readonly string[], work: Work, primary: string): string[] {
  const links = roots.flatMap(logs)
    .filter((log) => work.sessions.some((ref) =>
      ref.client === log.client && ref.session === log.session))
    .flatMap((log) => log.records
      .filter((row) => row.plan === work.point.plan && row.file === 'plan.md')
      .map((row) => ({ root: log.root, time: Date.parse(row.time) })));
  const linked = [...new Set(links.sort((a, b) => b.time - a.time).map(({ root }) => root))];

  return linked.length === 0 ? [primary] : linked;
}

// A checkpoint signs the plan.md under its own session's root, which the work
// does not record, and a later session may edit its own copy and release with
// no checkpoint: the claim takes a copy whose digest the checkpoint signed.
function signedPlan(roots: readonly string[], point: Checkpoint): string | undefined {
  const { plan, planDigest } = point;

  if (plan === undefined) {
    if (planDigest !== undefined) {
      throw new Error(CHANGED);
    }

    return undefined;
  }

  const copies = roots.flatMap((root) => planPath(root, plan) ?? []);

  if (copies.length === 0) {
    throw new Error('Missing or moved plan. Verify the checkpoint');
  }

  const signed = copies.find((path) => fileDigest(path) === planDigest);

  if (signed === undefined) {
    throw new Error(`The plan changed. No copy matches the checkpoint: ${ copies.join(', ') }. `
      + 'Reconcile before taking ownership');
  }

  return signed;
}

function checkpoint(
  current: Current,
  store: Store,
  request: { readonly task: string; readonly args: readonly string[]; readonly project: Project;
    readonly withOwnership: Ownership },
): string {
  const { cwd, env, session, client } = current;
  const { task, args, project, withOwnership } = request;
  const [number, summary, next, ...ids] = args;
  const line = Number(number);
  const log = [...new Set([project.primary, project.directory, cwd])].flatMap(logs)
    .find((source) => source.session === session && source.client === client);
  const entry = log?.records.find((row) => row.line === line);

  if (typeof entry?.prompt !== 'string' || summary === undefined || next === undefined
    || summary.trim() === '' || next.trim() === '' || task.trim() === '') {
    throw new Error('Give task, typed prompt line number, summary, next action and decision ids');
  }

  const decisions = decisionRows(env, [client]);
  const key = decisionSession({ client, session });

  if (ids.some((id) => !decisions.some((row) => row.id === id && row.session === key
    && row.project === log?.root))) {
    throw new Error('Use only decisions from this project and source session');
  }

  const following = log?.records.filter((row) => row.line > line) ?? [];
  const boundary = following.find((row) => typeof row.prompt === 'string');
  // The link hooks log every file of a topic; only a linked plan.md is signed.
  const plan = following.findLast((row) => typeof row.plan === 'string' && row.file === 'plan.md'
    && (boundary === undefined || row.line < boundary.line));
  const properties = typeof plan?.plan === 'string' && log !== undefined ? {
    plan: plan.plan, planDigest: planSignature(log.root, plan.plan),
  } : {};
  const stamp = treeStamp(project, env);
  const prepared = {
    task, source: { session, client, line, digest: entryDigest(entry) },
    summary, next, decisions: ids, ...properties,
  };

  return withOwnership(({ remaining, evidence }) => {
    const point = {
      ...prepared,
      ...evidence?.tree === stamp.digest
        ? { check: { command: evidence.command, exit: evidence.exit } }
        : {},
    };
    const resumed = listWork(store).find((prior) => !prior.released && prior.point.task === task
      && prior.sessions.at(-1)?.session === session && prior.sessions.at(-1)?.client === client);
    const work = resumed ?? openWork(store, point, {
      stamp, ...remaining === undefined ? {} : { remaining },
    });
    const { id, generation } = work;

    const references = work.point.references ?? [work.point.source];
    const latest = {
      ...work.point.plan === undefined ? {}
        : { plan: work.point.plan, planDigest: work.point.planDigest },
      ...point, source: work.point.source,
      references: [...references.filter((ref) => ref.client !== client || ref.session !== session),
        point.source],
      decisions: [...new Set([...work.point.decisions, ...ids])],
    };

    if (!updateWork(store, { client, session, id, generation }, { point: latest, stamp })) {
      throw new Error(isReleasedBy(work, current) ? RELEASED_HERE
        : 'The task was released or another session owns it');
    }

    return JSON.stringify({
      id, generation, source: work.point.source,
      remaining: workRecord(store, id).remaining ?? 'unknown',
    });
  });
}
