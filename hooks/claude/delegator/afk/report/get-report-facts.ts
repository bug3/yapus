import { basename, join } from 'node:path';
import { runGit } from '../../../../shared/git/run-git.ts';
import { getDefaultBranches } from '../state/get-default-branches.ts';
import { RUN_FILES } from '../state/get-run-directory.ts';
import type { EndReason, RunState } from '../state/read-run-state.ts';
import { type FenceChange, getFenceChanges } from './get-fence-changes.ts';
import { type FinishFiles, readFinishFiles } from './read-finish-files.ts';
import { readReportRows, type ReportRows } from './read-report-rows.ts';

// The handover the run started from: the commit HEAD named, the commit of
// the working tree, untracked files git does not ignore included, and the
// branch checked out then as a full ref, undefined when HEAD was detached.
export interface RestorePoint {
  readonly commit: string;
  readonly workTree: string;
  readonly branch: string | undefined;
}

export interface Commit {
  readonly id: string;
  readonly subject: string;
}

// Every fact of the report, each read from a command or a run file; none
// comes from a transcript, which holds the account's email.
export interface ReportFacts {
  readonly runId: string;
  // The run directory's name, which /afk undo takes.
  readonly runName: string;
  readonly reportPath: string;
  readonly endReason: EndReason | undefined;
  readonly finish: FinishFiles;
  readonly rows: ReportRows;
  readonly fences: readonly FenceChange[];
  // The commits HEAD holds since the restore point, newest first.
  readonly commits: readonly Commit[];
  // The checked-out branch, empty when HEAD is detached.
  readonly branch: string;
  // The branches that count as the default, as full refs.
  readonly defaultBranches: readonly string[];
  // The refs of the restore point, all under restorePrefix, and the branch
  // checked out at the handover, whose copy the report names.
  readonly restorePrefix: string;
  readonly restoreRefs: readonly string[];
  readonly handoverBranch: string | undefined;
}

const RESTORE_REF_PREFIX = 'refs/yapus/afk';

// The facts of the run's report, read from the run directory and from git in
// the project.
export function getReportFacts(state: RunState, restorePoint: RestorePoint): ReportFacts {
  const root = state.projectRoot;
  const finish = readFinishFiles(state.runDirectory);
  const fences = finish.list.kind === 'read' ? finish.list.value.fences : [];
  const rows = readReportRows(join(state.runDirectory, RUN_FILES.record));
  const backups = rows.rows.flatMap((row) => (row.kind === 'backup' ? [row.original] : []));
  const restorePrefix = `${ RESTORE_REF_PREFIX }/${ state.runId }/`;

  return {
    runId: state.runId,
    runName: basename(state.runDirectory),
    reportPath: join(state.runDirectory, RUN_FILES.report),
    endReason: state.endReason,
    finish,
    rows,
    fences: getFenceChanges(
      fences,
      { projectRoot: root, workTree: restorePoint.workTree, backups },
    ),
    commits: getLines(root, ['log', '--format=%h%x09%s', `${ restorePoint.commit }..HEAD`])
      .map(readCommit),
    branch: getLines(root, ['branch', '--show-current']).join(''),
    defaultBranches: getDefaultBranches(root),
    restorePrefix,
    restoreRefs: getLines(root, ['for-each-ref', '--format=%(refname)', restorePrefix]),
    handoverBranch: restorePoint.branch,
  };
}

function readCommit(line: string): Commit {
  const tab = line.indexOf('\t');

  return { id: line.slice(0, tab), subject: line.slice(tab + 1) };
}

// The non-empty lines git prints; a git command that fails throws.
function getLines(projectRoot: string, args: readonly string[]): string[] {
  const run = runGit(args, projectRoot, process.env);

  if (run.status !== 0) {
    throw new Error(`git ${ args.join(' ') } in ${ projectRoot }: exit ${ String(run.status) }`);
  }

  return run.stdout.split('\n').filter((line) => line !== '');
}
