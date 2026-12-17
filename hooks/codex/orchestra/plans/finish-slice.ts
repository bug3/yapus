import { join } from 'node:path';
import { field, readRecord } from '../../../shared/files/read-record.ts';
import { withLock } from '../../../shared/files/with-lock.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { runGit, runGitWithin } from '../../../shared/git/run-git.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { treeStamp } from '../../../shared/history/tree-stamp.ts';
import { snapshot } from '../jobs/ledger.ts';
import { readChange } from '../review/read-change.ts';
import { type Location, sliceState } from './slice-state.ts';

const COMMIT_TIMEOUT_MS = 30000;

// Called by the authorized parent only. The worker can only propose a patch.
export function finishSlice(where: Location, args: readonly string[]): string {
  const [path, id, subject, ...extra] = args;
  const { directory, cwd, env } = where;

  if (path === undefined || id === undefined || subject === undefined || extra.length !== 0) {
    throw new Error('Give plan path, slice id and one local commit subject');
  }

  const initial = sliceState(where, path, id);

  return withLock(initial.records, () => {
    const step = sliceState(where, path, id);

    if (step.digest !== initial.digest) {
      throw new Error('The plan changed. Review it again');
    }

    const check = readRecord(join(directory, 'check.json'));
    const project = projectIdentity(cwd, env);
    const stamp = treeStamp(project, env);
    const change = readChange(cwd, env);
    const { jobs } = snapshot(directory);
    const reviewer = jobs.findLast((job) => job.role === 'diff-reviewer'
      && job.tree === change.tree && job.slice === id);

    if (reviewer?.verdict !== 'APPROVE' || reviewer.state !== 'completed'
      || check.exit !== 0 || check.tree !== stamp.digest || stamp.branch === 'HEAD'
      || change.paths.some((file) => !step.slice.files.includes(file))
      || runGit(['diff', '--quiet', '--'], cwd, env).status !== 0) {
      throw new Error('Stage the slice alone, run its check and obtain APPROVE on that tree');
    }

    const writer = jobs.find((job) => job.id === reviewer.author);

    if (writer?.role !== 'finisher' || writer.slice !== id || writer.planDigest !== step.digest
      || writer.state !== 'completed' || writer.verdict !== 'PROPOSAL'
      || writer.thread === undefined || reviewer.thread === undefined
      || writer.thread === reviewer.thread) {
      throw new Error('Review the observed finisher proposal for this slice and plan revision');
    }

    // The finish reads and commits through the environment its evidence was read in.
    const git = (command: readonly string[]) => {
      const read = runGit(command, cwd, env);

      if (read.status !== 0) {
        throw new Error(`Cannot run git ${ command.join(' ') }. Check the index and HEAD`);
      }

      return read.stdout.trim();
    };
    const parent = git(['rev-parse', 'HEAD']);
    const tree = git(['write-tree']);
    // The shared runner sets literal pathspecs, and Git hands them on to the commit hooks.
    const { status } = runGitWithin(COMMIT_TIMEOUT_MS)(
      ['--no-literal-pathspecs', 'commit', '-m', subject], cwd, env,
    );

    if (status !== 0) {
      throw new Error(
        `git commit exited ${ String(status) }. Remove what its hooks or Git refuse and finish again`,
      );
    }

    const commit = git(['rev-parse', 'HEAD']);
    const landed = git(['rev-parse', `${ commit }^{tree}`]);

    // Nothing is reset: HEAD can hold more than this commit by now, and a commit
    // nobody approved is the person's to judge.
    if (landed !== tree) {
      throw new Error(
        `A commit hook or a later staging changed the tree: commit ${ commit } holds ${ landed }, not the approved ${ tree }, so the slice has no completion. The commit and the index stay. Undo it with git reset --soft ${ parent }, then check, review and finish the staged result`,
      );
    }

    writeRecord(step.path, {
      id, commit, tree, writer: writer.id, review: reviewer.id, command: field(check, 'command'),
      worktree: project.directory,
    });

    return commit;
  });
}
