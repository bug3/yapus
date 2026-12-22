import { rmSync } from 'node:fs';
import { readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { getSettingPath } from '../../../shared/settings/resolve-setting.ts';
import {
  listWork, type Store, type Work, workRecord,
} from '../../../shared/history/work-record.ts';
import { machineStore } from '../../../shared/store/layout/machine-store.ts';
import { verifyClosure } from './verify-closure.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { continueWork } from '../../../shared/handoff/continue-work.ts';
import { isSafeId } from '../../../shared/is-safe-id.ts';
import { DEFAULT_LIMIT, readLimit } from '../../../shared/settings/read-limit.ts';
import { countLaunches } from '../../shared/gates/launch/admit-launch.ts';
import { HANDOFF } from '../../shared/gates/launch/inherited-budget.ts';
import {
  NO_STATE_DIRECTORY,
  resolveStateDirectory,
} from '../../../shared/state/resolve-state-directory.ts';
import { type CheckEvidence, runCheck } from './run-check.ts';

const NO_PLUGIN_DATA = `${ NO_STATE_DIRECTORY }; run the command as the context of the person's `
  + 'request to hand the task over gives it, with its --plugin-data';

try {
  const [session, ...args] = process.argv.slice(2);
  const { env } = process;
  const cwd = env.CLAUDE_PROJECT_DIR ?? process.cwd();
  const plugin = args[0] === '--plugin-data' ? args[1] : env.CLAUDE_PLUGIN_DATA;

  if (args[0] === '--plugin-data') {
    args.splice(0, 2);
  }

  const settings = resolveStateDirectory(plugin, env);

  if (!isSafeId(session)) {
    throw new Error('Give the current session id');
  }

  const limit = settings.kind === 'resolved' ? readLimit(settings.path, session) : undefined;
  const budget = limit?.kind === 'value' && settings.kind === 'resolved'
    ? { remaining: Math.max(0, limit.value - countLaunches(settings.path, session)) } : {};

  if (['release', 'claim'].includes(args[0] ?? '')) {
    if (settings.kind !== 'resolved') {
      throw new Error(settings.kind === 'invalid' ? settings.detail : NO_PLUGIN_DATA);
    }

    if (limit?.kind === 'invalid') {
      throw new Error(`${ limit.path } holds no whole number; the person writes one there, `
        + `such as ${ String(DEFAULT_LIMIT) }, then retry`);
    }

    const unseen = verifyClosure(settings.path, session);

    if (unseen.length > 0) {
      process.stderr.write(`Not checked: ${ unseen.join(', ') } leaves no return in the record; `
        + 'make sure it has ended.\n');
    }
  }

  // A checkpoint's words after -- name the check it runs and records.
  const separator = args[0] === 'checkpoint' ? args.indexOf('--') : -1;
  const check: { evidence?: CheckEvidence } = separator < 0 ? {}
    : { evidence: runCheck(args.splice(separator).slice(1), { cwd, env }) };

  // The marker beforeClaim wrote for the claim of this call.
  const written: { marker?: Marker } = {};
  const beforeClaim = (work: Work) => {
    if (settings.kind !== 'resolved') {
      throw new Error('No active Claude storage for the task budget');
    }

    const store = { base: machineStore(env.HOME ?? ''), project: projectIdentity(cwd, env).id };
    const isBusy = listWork(store).some((entry) => !entry.released
      && entry.sessions.at(-1)?.client === 'claude'
      && entry.sessions.at(-1)?.session === session);

    if (isBusy) {
      throw new Error('Release the current task before claiming another in this session');
    }

    const path = getSettingPath(settings.path, HANDOFF, session);

    writeRecord(path, { format: 1, ...store, id: work.id, generation: work.generation });
    written.marker = { path, store, work };
  };
  let text: string;

  try {
    text = continueWork({
      client: 'claude', cwd, session, env, ...budget, ...check, beforeClaim,
    }, args);
  } catch (error) {
    // The marker of a claim that never took ownership would refuse every
    // launch of the session.
    if (written.marker !== undefined && !isOwner(written.marker, session)) {
      rmSync(written.marker.path, { force: true });
    }

    throw error;
  }

  if (settings.kind === 'resolved' && args[0] === 'release') {
    const path = getSettingPath(settings.path, HANDOFF, session);

    // A marker that names another work, or none that can be read, stays: the
    // session may still own the work it limits.
    if (readMarkedWork(path) === args[1]) {
      rmSync(path, { force: true });
    }
  }

  if (check.evidence !== undefined) {
    const { exit, cause } = check.evidence;

    process.stderr.write(cause === undefined ? `Check exited ${ String(exit) }.\n`
      : `Check counts as exit ${ String(exit) }. ${ cause }\n`);
  }

  process.stdout.write(`${ text }\n`);
} catch (error) {
  process.stderr.write(`Memento handoff failed. ${ getFirstLine(error) }\n`);
  process.exitCode = 2;
}

// The marker of an inherited budget a claim wrote, with the work as claimed.
interface Marker {
  readonly path: string;
  readonly store: Store;
  readonly work: Work;
}

// Whether the work record names the session as the writer at the generation
// of the marker's claim. A record that cannot be read counts as naming it, so
// the marker stays and the budget holds.
function isOwner({ store, work }: Marker, session: string): boolean {
  try {
    const saved = workRecord(store, work.id);
    const owner = saved.sessions.at(-1);

    return saved.generation === work.generation && owner?.client === 'claude'
      && owner.session === session;
  } catch {
    return true;
  }
}

// The id of the work the marker of an inherited budget names, or undefined
// when there is no marker or it cannot be read.
function readMarkedWork(path: string): unknown {
  try {
    return readRecord(path).id;
  } catch {
    return undefined;
  }
}
