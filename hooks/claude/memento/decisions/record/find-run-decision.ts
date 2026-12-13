import { realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { readRunRows, type StoredRow } from '../../../shared/afk/record/read-run-rows.ts';
import { readRunIndex, type RunIndexEntry } from '../../../shared/afk/run-index/read-run-index.ts';
import { getAfkDirectory, RUN_FILES } from '../../../shared/afk/state/get-run-directory.ts';
import { getRunIndexPath } from '../../../shared/afk/state/get-run-state-path.ts';
import type {
  DecisionRecordRow,
  ModelRow,
} from '../../../shared/decisions/store/decision-row-kinds.ts';

// The model row the person's record holds for a decision row of a run, the
// decision row's time and the name of the run's directory; a rule proposal,
// named and with the scope it proposes, for the caller to name its rules
// directory; why the number binds to no decision the person's record holds,
// or to one whose decision row has no time that can be read, for the caller
// to say what the answer becomes; or why the row cannot be bound.
export type RunDecision =
  | {
    readonly kind: 'decision';
    readonly model: ModelRow;
    readonly time: string;
    readonly run: string;
  }
  | { readonly kind: 'proposal'; readonly label: string; readonly scope: RuleScope }
  | { readonly kind: 'unrecorded'; readonly cause: string }
  | { readonly kind: 'untimed'; readonly cause: string }
  | { readonly kind: 'failure'; readonly detail: string };

export type RuleScope = 'project' | 'all';

// The project whose runs are read, the data dir whose run index lists them
// and the session the command was given in.
export interface RunPlace {
  readonly dataDir: string;
  readonly projectRoot: string;
  readonly sessionId: string;
}

// A run of the project, the name of its run directory,
// <DD>T<HH-MM-SS>Z_<sessionId>, and that session id.
interface ProjectRun {
  readonly entry: RunIndexEntry;
  readonly name: string;
  readonly session: string;
}

type Failure = Extract<RunDecision, { kind: 'failure' }>;

type ProjectRuns =
  | { readonly kind: 'runs'; readonly runs: readonly ProjectRun[] }
  | Failure;

type RunRows =
  | { readonly kind: 'rows'; readonly rows: readonly StoredRow[] }
  | Failure;

const DECISION = 'decision';
const PROPOSAL = 'proposal';
const ALL = 'all';
const PROJECT = 'project';
const SESSION_SEPARATOR = '_';

// Binds row n to the model row of that decision row: in the run whose
// directory's name is given, or else in the last run of the session the
// command was given in, or else in the project's last run, each as the run
// index of the data dir lists the project's runs, ended or not. The session's
// own run comes first since the report the person answers in a session is
// that session's run's, while a newer run of another session may exist. A
// run of the project is one whose directory lies in the project's directory
// of runs. Refuses a run named that the index does not hold for the project,
// a row the run does not hold and a row of another kind. With no run named
// and none of the project, and with a decision row the person's record holds
// no model row of, the number is unrecorded; with a model row but a decision
// row whose time cannot be read, it is untimed. A proposal of a scope other
// than all is taken as the project's. A run index or a record.jsonl that
// exists and cannot be read is a failure that names the file and its cause.
// Reads the run index, the run's record.jsonl and nothing else; the rows are
// the person's record as read once by the caller.
export function findRunDecision(
  place: RunPlace,
  request: { readonly row: number; readonly run?: string },
  rows: readonly DecisionRecordRow[],
): RunDecision {
  const { dataDir, projectRoot, sessionId } = place;
  const listed = listProjectRuns(dataDir, projectRoot);

  if (listed.kind === 'failure') {
    return listed;
  }

  const { runs } = listed;
  const run = request.run === undefined
    ? runs.findLast((candidate) => candidate.session === sessionId) ?? runs.at(-1)
    : runs.findLast((candidate) => candidate.name === request.run);

  if (run === undefined) {
    return request.run === undefined
      ? { kind: 'unrecorded', cause: 'the run index holds no afk run of this project' }
      : fail(`the run index holds no afk run ${ request.run } of this project; name the run by `
        + `its directory under ${ getAfkDirectory(projectRoot) }`);
  }

  const label = `row ${ String(request.row) } of run ${ run.name }`;
  const read = readRows(run.entry.runDirectory);

  if (read.kind === 'failure') {
    return read;
  }

  const stored = read.rows.find((row) => row.n === request.row);

  if (stored === undefined) {
    return fail(`there is no ${ label }; give the number the report shows`);
  }

  if (stored.kind === PROPOSAL) {
    return { kind: 'proposal', label, scope: stored.fields.scope === ALL ? ALL : PROJECT };
  }

  if (stored.kind !== DECISION) {
    return fail(`${ label } is a ${ stored.kind } row; confirm or correct a decision row`);
  }

  const model = rows.find((row) => row.kind === 'model' && row.run === run.entry.runId
    && row.runRow === request.row && row.session === run.session);

  if (model?.kind !== 'model') {
    return { kind: 'unrecorded', cause: `the decision record holds no model row of ${ label }` };
  }

  const { time } = stored.fields;

  // The caller asks for a quoted line later than this time, which no line is
  // of a time that cannot be read.
  return typeof time === 'string' && !Number.isNaN(Date.parse(time))
    ? { kind: 'decision', model, time, run: run.name }
    : { kind: 'untimed', cause: `${ label } has no time that can be read` };
}

// The project's runs in the order they started. A project with no directory
// of runs has none.
function listProjectRuns(dataDir: string, projectRoot: string): ProjectRuns {
  let afkDirectory: string;

  try {
    afkDirectory = realpathSync(getAfkDirectory(projectRoot));
  } catch {
    return { kind: 'runs', runs: [] };
  }

  let entries: readonly RunIndexEntry[];

  try {
    entries = readRunIndex(dataDir);
  } catch (error) {
    return failToRead(getRunIndexPath(dataDir), error);
  }

  const runs = entries
    .filter((entry) => dirname(dirname(entry.runDirectory)) === afkDirectory)
    .map((entry) => {
      const name = basename(entry.runDirectory);

      return { entry, name, session: name.slice(name.indexOf(SESSION_SEPARATOR) + 1) };
    });

  return { kind: 'runs', runs };
}

// The rows of the run's record.jsonl, none when it does not exist.
function readRows(runDirectory: string): RunRows {
  try {
    return { kind: 'rows', rows: readRunRows(runDirectory) };
  } catch (error) {
    return failToRead(join(runDirectory, RUN_FILES.record), error);
  }
}

// A file of the plugin's data or of a run that cannot be read is the
// machine's, not a defect of the program.
function failToRead(path: string, error: unknown): Failure {
  return fail(`cannot read ${ path }: ${ getFirstLine(error) }; make the file readable, then run `
    + 'the command again');
}

function fail(detail: string): Failure {
  return { kind: 'failure', detail };
}
