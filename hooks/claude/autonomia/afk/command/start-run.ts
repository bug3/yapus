import { spawnSync } from 'node:child_process';
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { countLaunches } from '../../../shared/gates/launch/admit-launch.ts';
import { LIMIT, readLimit } from '../../../../shared/settings/read-limit.ts';
import { getSettingPath } from '../../../../shared/settings/resolve-setting.ts';
import { getRestorePointRef } from '../restore-point/get-restore-point-ref.ts';
import {
  type RestorePoint,
  recordRestorePoint,
  removePointRefs,
} from '../../../../shared/afk/restore/record-restore-point.ts';
import { writeRestorePoint } from '../../../../shared/afk/restore/write-restore-point.ts';
import {
  addRunToIndex,
  removeRunFromIndex,
} from '../../../shared/afk/run-index/read-run-index.ts';
import {
  getAfkDirectory,
  getRunDirectory,
  getRunId,
  IGNORE_ALL,
  IGNORE_FILE,
} from '../../../../shared/afk/get-run-directory.ts';
import { getCallerGitEnv } from '../../../../shared/afk/restore/get-caller-git-env.ts';
import { parseMarker } from '../state/get-run-state-directory.ts';
import { withMarkerLock } from '../state/with-marker-lock.ts';
import { getActiveMarkerPath } from '../../../shared/afk/state/get-run-state-path.ts';
import { RUN_SESSION } from '../../../shared/afk/state/read-run-link.ts';
import type { Billing, RunState } from '../../../shared/afk/state/read-run-state.ts';
import { getTreeStamp } from '../../../../shared/afk/restore/get-tree-stamp.ts';
import { writeRunState } from '../state/write-run-state.ts';
import type { PlanChoice } from './read-plan-source.ts';
import { recordLaunchLimit, restoreLaunchLimit } from './words/record-launch-limit.ts';

// The launches a run may make past those its session made before it, so a
// run of many slices does not hand back for want of subagents.
export const RUN_LAUNCH_LIMIT = 200;

// The name, below the run's restore point ref, of the tree stamp of the
// state root's checkout at the start, recorded only when the run works in
// another work tree, so the report tells a change the run made there from one
// the person left before the run.
export const STATE_TREE = 'state-tree';

const HOUR_MS = 60 * 60 * 1000;
const PARENT = '..';
const EXISTING = 'EEXIST';
const STAGING_SUFFIX = '.new';
const GIT_TIMEOUT_MS = 60000;

// The point, and the tree stamp the start recorded under STATE_TREE, absent
// when it recorded none.
type RecordedPoint =
  | { readonly kind: 'point'; readonly point: RestorePoint; readonly stamp: string | undefined }
  | { readonly kind: 'failure'; readonly detail: string };

export interface RunStart {
  // CLAUDE_PLUGIN_DATA, which holds the marker that a run is active.
  readonly pluginDataDir: string;
  // The state directory, which holds the run state and the run index.
  readonly dataDir: string;
  readonly sessionId: string;
  readonly projectRoot: string;
  readonly workRoot: string;
  readonly recordDirectory: string | undefined;
  readonly startedAt: string;
  readonly hours: number;
  readonly nestedSessions: boolean;
  readonly apiSteps: number;
  readonly text: string | undefined;
  readonly billing: Billing;
  readonly plan: PlanChoice;
}

export type StartedRun =
  | { readonly kind: 'started'; readonly state: RunState; readonly point: RestorePoint }
  | { readonly kind: 'failure'; readonly detail: string };

// Starts the run: the run directory under the project root, kept out of git by
// the ignore file of the directory of runs, the restore point of the work root
// under refs/yapus/afk/<run id> and its refs.json, with the tree stamp of the
// project root's checkout under STATE_TREE there when the roots differ, the
// run's entry in the machine's run index, which an undo asks for and which
// names the work root only when it differs from the project root, the
// session's launch limit with a record of the one it replaces, the run state
// and the marker that a run is active on the machine, in the plugin's data
// directory, which the start creates when it is absent. The marker names the
// state directory, so the run's programs find it whatever their environment
// says; a marker another run left stands when it names the same directory.
// Nothing is written when a link leads the run directory out of the project,
// nor when something stands at the run directory's path already, such as the
// directory of a run of the session that started in the same second: the
// start creates it only where nothing stands, so it never writes into or takes
// back another start's directory.
// When the restore point cannot be recorded the run directory is removed and
// only the ignore file stays. When the marker cannot be written, or names
// another state directory, the start fails and takes back what it wrote: the
// run state, so an active run state never lacks its marker, the session's
// launch limit, the run's index entry, its run directory and the refs its
// restore point and its state tree created, so neither an undo nor a report takes a
// run that did not start; a step of that take-back that fails throws with its
// cause.
export function startRun(start: RunStart): StartedRun {
  const { pluginDataDir, dataDir, sessionId, projectRoot, workRoot, startedAt } = start;
  const runId = getRunId(startedAt);
  const runDirectory = getRunDirectory(projectRoot, sessionId, startedAt);
  const outside = getOutsideRefusal(projectRoot, runDirectory);

  if (outside !== undefined) {
    return { kind: 'failure', detail: outside };
  }

  if (!reserveRunDirectory(runDirectory)) {
    return {
      kind: 'failure',
      detail: `the run directory ${ runDirectory } stands already; the run did not start; `
        + 'type /afk again',
    };
  }

  writeIgnoreFile(projectRoot);

  const point = recordPoint(start, runId, runDirectory);

  if (point.kind === 'failure') {
    return point;
  }

  writeRestorePoint(runDirectory, point.point);
  addRunToIndex(dataDir, {
    runDirectory,
    runId,
    ...workRoot === projectRoot ? {} : { workRoot },
  });
  const launchesBefore = countLaunches(dataDir, sessionId);

  writeLaunchLimit(dataDir, sessionId, launchesBefore);

  const state: RunState = {
    runDirectory,
    projectRoot,
    workRoot,
    pluginDataDir,
    recordDirectory: start.recordDirectory,
    runId,
    startedAt,
    deadline: new Date(Date.parse(startedAt) + Math.round(start.hours * HOUR_MS)).toISOString(),
    plan: start.plan.plan,
    planSource: start.plan.planSource,
    text: start.text,
    billing: start.billing,
    nestedSessions: start.nestedSessions,
    apiSteps: start.apiSteps,
    launchesBefore,
    unchangedStops: 0,
    endedAt: undefined,
    endReason: undefined,
  };

  // A run of the session's own ends the link to an earlier session's run.
  rmSync(getSettingPath(dataDir, RUN_SESSION, sessionId), { force: true });

  const statePath = writeRunState(dataDir, sessionId, state);

  const refusal = writeMarker(pluginDataDir, dataDir);

  if (refusal !== undefined) {
    rmSync(statePath, { force: true });
    restoreLaunchLimit(dataDir, sessionId, 0);

    takeBackStart(start, { runDirectory, runId, point: point.point, stamp: point.stamp });

    return { kind: 'failure', detail: refusal };
  }

  return { kind: 'started', state, point: point.point };
}

// Writes the marker naming the state directory, under the marker's lock and
// only where no file stands, so two starts at once never replace each
// other's; a marker that names the same directory already, another run's, is
// kept. Returns why the run does not start, or undefined.
function writeMarker(pluginDataDir: string, dataDir: string): string | undefined {
  const marker = getActiveMarkerPath(pluginDataDir);

  try {
    mkdirSync(pluginDataDir, { recursive: true });

    return withMarkerLock(marker, () => placeMarker(marker, dataDir));
  } catch (error) {
    return `cannot write the marker that a run is active: ${ getFirstLine(error) }; the run `
      + `did not start; make ${ pluginDataDir } a writable directory, then type /afk again`;
  }
}

// Puts the marker where no file stands; a marker that stands is kept when it
// names the same directory.
function placeMarker(marker: string, dataDir: string): string | undefined {
  if (publishMarker(marker, `${ dataDir }\n`)) {
    return undefined;
  }

  return parseMarker(readFileSync(marker, 'utf8')) === dataDir
    ? undefined
    : `the marker that a run is active, ${ marker }, does not name the state directory `
      + `${ dataDir }; the run did not start; type /afk again, which takes the directory the `
      + 'marker names, or remove the marker when no /afk run is active on this machine';
}

// Writes text at the marker only where no file stands, and tells whether it
// did. The whole text goes to a file beside it that is linked at its path, so
// no reader, which takes no lock, ever sees the marker before it is whole, and
// a start killed at any point leaves no empty marker. Where the link fails for
// another reason than a file standing there, as on a filesystem without hard
// links, that file is renamed to the marker's path when no file stands there,
// which every writer of the marker checks under its lock. The file beside it
// is removed whatever fails. Limit: a rename replaces what stands, so where
// two starts both find the lock stale in the same moment (withMarkerLock),
// the later one's marker replaces the earlier one's; such a filesystem offers
// no exclusive create that a reader sees only whole.
function publishMarker(marker: string, text: string): boolean {
  const staging = `${ marker }.${ String(process.pid) }${ STAGING_SUFFIX }`;

  try {
    writeFileSync(staging, text);

    try {
      linkSync(staging, marker);

      return true;
    } catch (error) {
      if (isExisting(error)) {
        return false;
      }
    }

    if (lstatSync(marker, { throwIfNoEntry: false }) !== undefined) {
      return false;
    }

    renameSync(staging, marker);

    return true;
  } finally {
    rmSync(staging, { force: true });
  }
}

// Why the start must not write, or undefined: the real path of the nearest
// part of the run directory's path that exists, the run directory itself,
// .yapus/afk or a directory above them, lies outside the project root's real
// path, so a link on the way would carry the run's files elsewhere.
function getOutsideRefusal(projectRoot: string, runDirectory: string): string | undefined {
  const existing = findExisting(runDirectory);
  const real = realpathSync(existing);
  const path = relative(realpathSync(projectRoot), real);
  const isInside = path !== PARENT && !path.startsWith(`${ PARENT }${ sep }`) && !isAbsolute(path);

  return isInside
    ? undefined
    : `${ existing } leads to ${ real }, outside the project; make it a directory inside the `
      + 'project, then type /afk again';
}

function findExisting(path: string): string {
  return existsSync(path) ? path : findExisting(dirname(path));
}

// Creates the run directory, its parents as needed, and tells whether it did:
// false when the directory stands already.
function reserveRunDirectory(runDirectory: string): boolean {
  mkdirSync(dirname(runDirectory), { recursive: true });

  try {
    mkdirSync(runDirectory);

    return true;
  } catch (error) {
    if (isExisting(error)) {
      return false;
    }

    throw error;
  }
}

// The ignore file is written only when nothing stands at its path, so the
// person's own edit of it stays and a link there is never followed; it
// ignores itself too, so the restore point holds no run.
function writeIgnoreFile(projectRoot: string): void {
  const path = join(getAfkDirectory(projectRoot), IGNORE_FILE);

  mkdirSync(dirname(path), { recursive: true });

  try {
    writeFileSync(path, IGNORE_ALL, { flag: 'wx' });
  } catch (error) {
    if (!isExisting(error)) {
      throw error;
    }
  }
}

function isExisting(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === EXISTING;
}

// The restore point of the work root and, when the roots differ, the ref of
// the project root's tree stamp recorded before it; on a failure the run
// directory and the ref this start created are removed, the ref as far as git
// can.
function recordPoint(start: RunStart, runId: string, runDirectory: string): RecordedPoint {
  const ref = getRestorePointRef(runId);
  const stateTree = start.workRoot === start.projectRoot ? undefined : `${ ref }/${ STATE_TREE }`;
  let stamp: string | undefined;

  try {
    if (stateTree !== undefined) {
      const tree = getTreeStamp(start.projectRoot);

      runGit(start.projectRoot, ['update-ref', stateTree, tree, '']);
      stamp = tree;
    }

    return { kind: 'point', point: recordRestorePoint(start.workRoot, ref), stamp };
  } catch (error) {
    rmSync(runDirectory, { recursive: true, force: true });

    if (stateTree !== undefined && stamp !== undefined) {
      spawnSync('git', ['update-ref', '-d', stateTree], {
        cwd: start.projectRoot,
        env: getCallerGitEnv(process.env),
        timeout: GIT_TIMEOUT_MS,
      });
    }

    return {
      kind: 'failure',
      detail: `cannot record the restore point: ${ getFirstLine(error) }; the run did not start`,
    };
  }
}

// Takes back what a start wrote after its run directory, once its run state
// and launch limit are back: the run's index entry, its run directory, the
// refs its restore point created in the work root and the state tree's ref it
// created in the project root, each only while it names what the start
// recorded, so another run's refs under the same ref stay. A step that fails
// throws, naming its cause, after the steps before it.
function takeBackStart(
  start: RunStart,
  run: {
    readonly runDirectory: string;
    readonly runId: string;
    readonly point: RestorePoint;
    readonly stamp: string | undefined;
  },
): void {
  const { runDirectory, runId, point, stamp } = run;
  const ref = getRestorePointRef(runId);

  removeRunFromIndex(start.dataDir, { runDirectory: realpathSync(runDirectory), runId });
  rmSync(runDirectory, { recursive: true, force: true });

  removePointRefs(start.workRoot, ref, point);

  if (stamp !== undefined) {
    runGit(start.projectRoot, ['update-ref', '-d', `${ ref }/${ STATE_TREE }`, stamp]);
  }
}

// Runs git with args in cwd in the caller's git environment; a failure throws
// with git's first line.
function runGit(cwd: string, args: readonly string[]): void {
  const run = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: getCallerGitEnv(process.env),
    timeout: GIT_TIMEOUT_MS,
  });

  if (run.error !== undefined) {
    throw run.error;
  }

  if (run.status !== 0) {
    throw new Error(`git ${ args.join(' ') } in ${ cwd }: ${ run.stderr.split('\n')[0] ?? '' }`);
  }
}

// Sets the run's launch limit, the session's launches so far plus
// RUN_LAUNCH_LIMIT, in the session's file, recording the file as it was,
// which the end of the run puts back, and as the start leaves it, which tells
// the end whether the person changed it during the run. A higher limit in
// force for the session is left as it is.
function writeLaunchLimit(dataDir: string, sessionId: string, launchesBefore: number): void {
  const path = getSettingPath(dataDir, LIMIT, sessionId);
  const own = readLimit(dataDir, sessionId);
  const limit = launchesBefore + RUN_LAUNCH_LIMIT;
  const text = own.kind === 'value' && own.value >= limit ? undefined : `${ String(limit) }\n`;

  recordLaunchLimit(dataDir, sessionId, text);

  if (text === undefined) {
    return;
  }

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
