import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { field, readRecord } from '../../../shared/files/read-record.ts';
import { withLock } from '../../../shared/files/with-lock.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import {
  runGit, runGitWithin, stderrOf, withoutLocalGitVariables,
} from '../../../shared/git/run-git.ts';
import { excerpt } from '../../../shared/handoff/search-sessions.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { treeStamp } from '../../../shared/history/tree-stamp.ts';
import { type Job, snapshot } from '../jobs/ledger.ts';
import { readChange } from '../review/read-change.ts';
import { type Location, sliceState } from './slice-state.ts';

const COMMIT_TIMEOUT_MS = 30000;
// The lock's usual wait, for the reads of a finish ahead, and the limit of its
// commit: that finish holds the lock across both.
const LOCK_WAIT_MS = 2000 + COMMIT_TIMEOUT_MS;
const MS_PER_SECOND = 1000;

// HEAD before the commit and the staged tree the approval covers.
interface Approved {
  readonly parent: string;
  readonly tree: string;
}

interface Head {
  readonly commit: string;
  readonly tree: string;
  readonly parents: string;
}

// Runs git commit on the index and passes all it wrote to stderr, a commit
// hook's lines among them, to this process's stderr however it ended. Returns
// how it ended when not with exit 0: its exit code with the first line of that
// stderr, or the runner's error for a passed limit, a kill or a failed start.
function runCommit(where: Location, subject: string): string | undefined {
  // The shared runner sets literal pathspecs, and Git hands them on to the commit hooks.
  const command = ['--no-literal-pathspecs', 'commit', '-m', subject];

  try {
    // The commit keeps its caller's identity and loses only what would send it
    // to another index or repository than the evidence was read from.
    const git = runGitWithin(COMMIT_TIMEOUT_MS, withoutLocalGitVariables);
    const { status, stderr } = git(command, where.cwd, where.env);
    const exit = `git commit exited ${ String(status) }`;
    const reason = excerpt(stderr);

    process.stderr.write(stderr);

    if (status === 0) {
      return undefined;
    }

    return reason === '' ? exit : `${ exit } (${ reason })`;
  } catch (error) {
    process.stderr.write(stderrOf(error));

    const limit = `limit ${ String(COMMIT_TIMEOUT_MS / MS_PER_SECOND) } s`;

    return `git commit gave no exit code (${ getFirstLine(error) }; ${ limit })`;
  }
}

function readHead(git: (command: readonly string[]) => string): Head {
  const commit = git(['rev-parse', 'HEAD']);
  const [tree = '', ...parents] = git(['rev-parse', `${ commit }^{tree}`, `${ commit }^@`])
    .split('\n');

  return { commit, tree, parents: parents.join(' ') };
}

// Why what the commit command left is no completion, or undefined when it ended
// with exit 0 and HEAD is one commit over the parent, holding the approved tree.
// Nothing is reset: HEAD can hold more than this finish's commit, and a commit
// nobody approved is the person's to judge.
function refusal(head: Head, approved: Approved, failure?: string): string | undefined {
  const { parent, tree } = approved;
  const { commit } = head;
  const ended = failure ?? 'git commit exited 0';
  const kept = 'so the slice has no completion. The commit and the index stay';
  const undo = `Undo it with git reset --soft ${ parent }`;
  const moved =
    `HEAD moved from ${ parent } to ${ commit }, which is not one commit over it, so the slice has no completion. The commits and the index stay. Read git log ${ parent }..${ commit } before any undo`;
  const changed =
    `A commit hook or a later staging changed the tree: commit ${ commit } holds ${ head.tree }, not the approved ${ tree }, ${ kept }. ${ undo }; a finish of the staged result then asks for one observed finisher proposal that wrote it exactly or one committed finisher whose landed commits hold it exactly, a check and an APPROVE of that tree`;
  const unclaimed =
    `${ ended } and HEAD moved from ${ parent } to ${ commit }, a commit the finish cannot show it made, so the slice has no completion. The finish resets neither HEAD nor the index. Read git show ${ commit } before any undo`;
  const unmoved =
    `${ ended } and no commit landed. The finish resets neither HEAD nor the index. Remove the cause and finish again`;

  if (commit === parent) {
    return unmoved;
  }

  if (head.parents !== parent) {
    return moved;
  }

  // Only a commit command that exited 0 shows that it made the commit: one with
  // another exit code can have stopped before or after its commit, one cut off
  // too, and another writer can have committed meanwhile, with any subject.
  if (failure !== undefined) {
    return unclaimed;
  }

  return head.tree === tree ? undefined : changed;
}

// Why the diff review of the staged tree does not count for slice id: a job
// holds a slice only when the diff reviewer was started with the argument slice.
function unsliced(id: string, slice: string | undefined): string {
  const named = slice === undefined ? 'names no slice' : `names slice ${ slice }`;

  return (
    `The diff review of the staged tree ${ named }, not ${ id }. Start the diff reviewer with the argument slice ${ id } and obtain APPROVE on that tree`
  );
}

// Why the approved review has no finisher behind it, neither an observed proposal
// nor a committed finisher's landed commits. A review that names no author is
// judged by its files: observe-proposal.ts keeps the last observed proposal
// alone, of whatever role, and names it only for exactly the files it wrote, so a
// review over other files, those of more than one proposal among them, has no
// author.
function unobserved(directory: string, reviewer: Job, reviewed: readonly string[]): string {
  const file = join(directory, 'author.json');
  const wrote = reviewer.author === undefined && existsSync(file)
    ? readRecord(file).paths : undefined;

  if (!Array.isArray(wrote) || JSON.stringify(wrote) === JSON.stringify(reviewed)) {
    return (
      'Review the observed finisher proposal, or the commits of a committed finisher landed with git cherry-pick --no-commit, for this slice and plan revision'
    );
  }

  return (
    `The review covers ${ reviewed.join(', ') }, but the last observed proposal wrote ${ wrote.join(', ') }, and a review has an author only when one proposal wrote exactly its files or one committed finisher's commits hold them. Restore the reviewed files from HEAD, which discards their edits, apply one finisher proposal that holds the slice's whole change or land one committed finisher's commits, then stage, check and review it`
  );
}

// Called by the authorized parent only. A worker proposes a patch or commits in
// its own folder; only this finish commits in the main checkout.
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

    // The finish reads the index and HEAD through the environment its evidence was read in.
    const git = (command: readonly string[]) => {
      const read = runGit(command, cwd, env);

      if (read.status !== 0) {
        throw new Error(`Cannot run git ${ command.join(' ') }. Check the index and HEAD`);
      }

      return read.stdout.trim();
    };
    // Written before the approval is read and again after it: an index that is
    // one tree at both ends is the index the review and the check cover.
    const tree = git(['write-tree']);
    const check = readRecord(join(directory, 'check.json'));
    const project = projectIdentity(cwd, env);
    const stamp = treeStamp(project, env);
    const change = readChange(cwd, env);
    const { jobs } = snapshot(directory);
    const reviews = jobs.filter((job) => job.role === 'diff-reviewer' && job.tree === change.tree);
    const reviewer = reviews.findLast((job) => job.slice === id);
    const last = reviews.at(-1);

    if (reviewer === undefined && last !== undefined) {
      throw new Error(unsliced(id, last.slice));
    }

    if (reviewer?.verdict !== 'APPROVE' || reviewer.state !== 'completed'
      || check.exit !== 0 || check.tree !== stamp.digest || stamp.branch === 'HEAD'
      || change.paths.some((file) => !step.slice.files.includes(file))
      || runGit(['diff', '--quiet', '--'], cwd, env).status !== 0) {
      throw new Error('Stage the slice alone, run its check and obtain APPROVE on that tree');
    }

    const writer = jobs.find((job) => job.id === reviewer.author);

    if (writer?.role !== 'finisher' || writer.slice !== id || writer.planDigest !== step.digest
      || writer.state !== 'completed'
      || (writer.verdict !== 'PROPOSAL' && writer.verdict !== 'COMMITTED')
      || writer.thread === undefined || reviewer.thread === undefined
      || writer.thread === reviewer.thread) {
      throw new Error(unobserved(directory, reviewer, change.paths));
    }

    if (git(['write-tree']) !== tree) {
      throw new Error(
        'The staged tree changed while its approval was read. Stage the slice alone, run its check and obtain APPROVE on that tree',
      );
    }

    const approved = { parent: git(['rev-parse', 'HEAD']), tree };

    // The stamp's digest hashes the revision, so with the check's digest equal
    // to it, the stamp's revision is the one the check saw. HEAD can move with
    // the index kept after that read, and the commit would land on its new value.
    if (approved.parent !== stamp.revision) {
      throw new Error(
        `HEAD moved from ${ stamp.revision } to ${ approved.parent } after the check and the review were read, so the finish commits nothing. Run the slice's check again and obtain APPROVE on that tree`,
      );
    }

    const failure = runCommit(where, subject);
    const head = readHead(git);
    const refused = refusal(head, approved, failure);

    if (refused !== undefined) {
      throw new Error(refused);
    }

    writeRecord(step.path, {
      id, commit: head.commit, tree, writer: writer.id, review: reviewer.id,
      command: field(check, 'command'), worktree: project.directory,
    });

    return head.commit;
  }, LOCK_WAIT_MS);
}
