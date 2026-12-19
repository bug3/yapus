import { closeSync, existsSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { readRecord, type Fields } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { type GitRun, runGit } from '../../../shared/git/run-git.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { sumLines } from '../../../shared/orchestra/sum-lines.ts';
import { readBugHunt } from '../../../shared/settings/read-bug-hunt.ts';
import { machineStore, settingsRoot } from '../../../shared/store/layout/machine-store.ts';
import type { Hook } from '../../session/read-hook.ts';
import { snapshot } from '../jobs/ledger.ts';
import { isPrivatePath } from '../review/is-private-path.ts';
import { readChange } from '../review/read-change.ts';
import { type Policy, policy } from './policy.ts';

const STATUS = ['status', '--porcelain=v2', '-z', '--no-renames', '--untracked-files=all',
] as const;
const UNTRACKED = '? ';
const NEWLINE = 10;

// What a stop reads of one new file and of all of them. A file past either bound counts
// as UNREAD_LINES, past every line threshold of the policy, so it asks for the review.
const FILE_READ_BYTES = 1024 * 1024;
const STOP_READ_BYTES = 4 * FILE_READ_BYTES;
const UNREAD_LINES = Number.MAX_SAFE_INTEGER;
const UNCOVERED = 'Orchestra stop review is off for this session. The tree held uncommitted '
  + 'changes before Orchestra saw it. Request reviews through the start tool, or commit and '
  + 'start a new session.';

type Git = (args: readonly string[]) => GitRun;

// The tree a review must match, absent when the change cannot be read whole, with the gap.
interface Read {
  readonly tree?: string;
  readonly gap: string;
}

const NO_TREE: Read = { gap: '' };

// The numstat record of one new file, the bytes read for it and its path when unread.
interface Counted {
  readonly row: string;
  readonly size: number;
  readonly unread?: string;
}

// The numstat records of the new files, the paths left unread and the bytes left to read.
interface Additions {
  readonly rows: string;
  readonly unread: readonly string[];
  readonly left: number;
}

// The notice for a session whose tree Git could not list or read, with the cause.
function unread(cause: string): string {
  return `Orchestra stop review is off for this session. The tree could not be read: ${ cause
  }. Request reviews through the start tool.`;
}

// The line for a stop whose listing of untracked files failed, with the cause.
function uncounted(cause: string): string {
  return `Orchestra did not count new files: ${ cause }. New files do not count toward the `
    + 'stop review until Git lists them.';
}

// The status listing. A listing Git ends with an error throws, as a timeout does.
function listing(git: Git): string {
  const status = git(STATUS);

  if (status.status !== 0) {
    throw new Error(`git status: ${ getFirstLine(status.stderr) }`);
  }

  return status.stdout;
}

// The untracked paths of a status listing, from the repository root.
function untrackedPaths(status: string): string[] {
  return status.split('\0').filter((row) => row.startsWith(UNTRACKED))
    .map((row) => row.slice(UNTRACKED.length));
}

// What tells an untracked file from its state at the baseline, with no read of the file.
function stamp(root: string, path: string): string {
  const entry = lstatSync(join(root, path), { throwIfNoEntry: false });

  return entry === undefined ? '' : `${ String(entry.size) } ${ String(entry.mtimeMs) }`;
}

// The bytes of a file of at most limit bytes, or undefined for a larger one, one that grew
// past limit while read, or one that cannot be read.
function readBounded(file: string, limit: number): Buffer | undefined {
  try {
    const descriptor = openSync(file, 'r');

    try {
      const bytes = Buffer.alloc(limit + 1);
      let size = 0;
      let count = -1;

      while (size <= limit && count !== 0) {
        count = readSync(descriptor, bytes, size, limit + 1 - size, size);
        size += count;
      }

      return size > limit ? undefined : bytes.subarray(0, size);
    } finally {
      closeSync(descriptor);
    }
  } catch {
    return undefined;
  }
}

// The numstat record of a new file once Git tracks it and the bytes read for it: its line
// count, or dashes for a binary file and for a path that is no regular file. A file Git
// names that cannot be found, such as a name that is not UTF-8, cannot be read or holds
// more than limit bytes is unread.
function addition(root: string, path: string, limit: number): Counted {
  const file = join(root, path);
  const entry = lstatSync(file, { throwIfNoEntry: false });

  if (entry !== undefined && !entry.isFile()) {
    return { row: `-\t-\t${ path }\0`, size: 0 };
  }

  const bytes = entry === undefined || entry.size > limit
    ? undefined : readBounded(file, Math.min(limit, entry.size));

  if (bytes === undefined) {
    return { row: `${ String(UNREAD_LINES) }\t0\t${ path }\0`, size: 0, unread: path };
  }

  if (bytes.includes(0)) {
    return { row: `-\t-\t${ path }\0`, size: bytes.length };
  }

  const ends = bytes.filter((byte) => byte === NEWLINE).length;
  const lines = bytes.length > 0 && bytes.at(-1) !== NEWLINE ? ends + 1 : ends;

  return { row: `${ String(lines) }\t0\t${ path }\0`, size: bytes.length };
}

// What the session starts from: each untracked file with its stamp and whether the tree
// held nothing else, or the cause that kept Git from listing it.
function baseline(git: Git, initial: string, env: NodeJS.ProcessEnv): Fields {
  try {
    const status = listing(git);
    const root = projectIdentity(initial, env).directory;

    return {
      untracked: Object.fromEntries(untrackedPaths(status).map((path) =>
        [path, stamp(root, path)])),
      clean: status.split('\0').filter(Boolean).every((row) => row.startsWith(UNTRACKED)),
    };
  } catch (error) {
    return { clean: false, gap: getFirstLine(error) };
  }
}

// The numstat records of the untracked files that are new or changed since the baseline,
// with the files left unread. A file that cannot be found is never taken as unchanged.
function additions(git: Git, root: string, known: Fields): Additions {
  return untrackedPaths(listing(git)).filter((path) => {
    const now = stamp(root, path);

    return now === '' || known[path] !== now;
  }).reduce<Additions>(({ rows, unread: missed, left }, path) => {
    const counted = addition(root, path, Math.min(FILE_READ_BYTES, left));

    return {
      rows: rows + counted.row, left: left - counted.size,
      unread: counted.unread === undefined ? missed : [...missed, counted.unread],
    };
  }, { rows: '', unread: [], left: STOP_READ_BYTES });
}

// The commits of the project's finished slices, read where sliceState keeps their records.
function sliceCommits(home: string, project: string): unknown[] {
  const records = join(machineStore(home), 'projects', project, 'slices');

  if (!existsSync(records)) {
    return [];
  }

  return readdirSync(records, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.json'))
    .map((name) => readRecord(join(records, name)).commit);
}

// The review starts past the slice commits that follow the start revision one after
// another. Any other commit ends that run, so no commit without a review leaves the diff.
function pastSlices(revision: string, log: string, finished: readonly unknown[]): string {
  return log.split('\n').filter(Boolean).reduce((base, line) => {
    const [commit, ...parents] = line.split(' ');
    const isNext = parents.length === 1 && parents[0] === base && finished.includes(commit);

    return isNext && commit !== undefined ? commit : base;
  }, revision);
}

// The numstat records of the tracked change from base, or undefined when Git fails.
function numstatFrom(git: Git, base: string): string | undefined {
  const diff = git(['diff', '--numstat', '-z', '--no-renames', base, '--']);

  return diff.status === 0 ? diff.stdout : undefined;
}

// The paths of numstat records.
function paths(numstat: string): string[] {
  return numstat.split('\0').filter(Boolean).map((entry) => entry.split('\t').slice(2).join('\t'));
}

// The tree a review of the change from base matches, or the gap that keeps Git from
// reading the change whole.
function readTree(hook: Hook, base: string, tip: string): Read {
  try {
    return { tree: readChange(hook.initial, hook.env, base === tip ? undefined : base).tree,
      gap: '' };
  } catch (error) {
    // No review can match a diff that cannot be read whole, so the block names its gap.
    return { gap: `${ getFirstLine(error) }. ` };
  }
}

// The reviews the policy asks for a change of these numstat records.
function rulesOf(numstat: string, isHunt: boolean): Policy {
  const entries = numstat.split('\0').filter(Boolean);
  const lines = entries.reduce((total, entry) => {
    const [added, deleted] = entry.split('\t');

    return added === '-' ? total : total + Number(added) + Number(deleted);
  }, 0);

  return policy({
    files: entries.length, modules: 1, slices: 1, changed: lines, checks: 1, decided: true,
    code: sumLines(numstat), failures: 0, bugHunt: isHunt,
    // A file left unread is never taken as a plan, since read it may be binary.
    planOnly: entries.every((entry) => /^\d+\t\d+\t\.yapus\/plans\//.test(entry)
      && !entry.startsWith(`${ String(UNREAD_LINES) }\t`)),
  });
}

export function stopReview(hook: Hook): Fields | undefined {
  const { initial, env, event, runtime, home, session } = hook;
  const directory = join(runtime, 'orchestra');
  const file = join(directory, 'start.json');
  const git = (args: readonly string[]) => runGit(args, initial, env);
  const head = git(['rev-parse', '--verify', 'HEAD']);

  if (head.status !== 0) {
    return undefined;
  }

  // The first start or stop that reaches here sets the baseline, so a session that started
  // with the switch off gets one at its first stop, and a compaction keeps the first one.
  // A file that was untracked at the baseline is no work of the session until it changes.
  if (!existsSync(file)) {
    writeRecord(file, { revision: head.stdout.trim(), ...baseline(git, initial, env) });
  }

  if (event !== 'Stop' || hook.input.stop_hook_active === true) {
    return undefined;
  }

  const start = readRecord(file);
  const { revision, clean, untracked, gap: cause } = start;

  if (typeof revision !== 'string' || !/^[0-9a-f]{40,64}$/.test(revision)) {
    return undefined;
  }

  if (clean !== true) {
    if (start.noticed === true) {
      return undefined;
    }

    // Edits that predate the baseline stay out of the review. The person reads that once.
    writeRecord(file, { ...start, noticed: true });

    return { systemMessage: typeof cause === 'string' ? unread(cause) : UNCOVERED };
  }

  const project = projectIdentity(initial, env);
  const log = git(['log', '--first-parent', '--reverse', '--format=%H %P', `${ revision }..HEAD`]);
  const base = pastSlices(revision, log.stdout, sliceCommits(home, project.id));
  const hunt = readBugHunt(settingsRoot(home), session);
  const isHunt = hunt.kind === 'value' && hunt.value === 'on';
  // The diff review starts past the finished slices. The bug hunts count the whole change
  // from the start revision, as Claude Code's hunt counts every slice of a plan.
  const huntBase = isHunt ? revision : base;
  const diff = numstatFrom(git, base);
  const huntDiff = huntBase === base ? diff : numstatFrom(git, huntBase);

  if (diff === undefined || huntDiff === undefined) {
    return undefined;
  }

  let untrackedRows = '';
  let unreadPaths: readonly string[] = [];
  let omission = '';

  try {
    ({ rows: untrackedRows, unread: unreadPaths } = additions(git, project.directory,
      isRecord(untracked) ? untracked : {}));
  } catch (error) {
    // The tracked diff still counts, and the next stop lists the untracked files again.
    omission = uncounted(getFirstLine(error));
  }

  // The person reads once a session that new files went uncounted; the record of it
  // changes nothing in the gate.
  const isUntold = omission !== '' && start.uncountedNoticed !== true;
  const pass = (): Fields | undefined => {
    if (!isUntold) {
      return undefined;
    }

    writeRecord(file, { ...start, uncountedNoticed: true });

    return { systemMessage: omission };
  };
  const numstat = diff + untrackedRows;
  const huntNumstat = huntDiff + untrackedRows;
  const rules = rulesOf(numstat, isHunt);
  const hunters = huntBase === base ? rules.hunters : rulesOf(huntNumstat, isHunt).hunters;

  if (!rules.review && hunters === 0) {
    return pass();
  }

  const { jobs } = snapshot(directory);
  const tip = head.stdout.trim();
  // After a failed listing no review can match, and a second listing could use up the
  // hook's time, so the tracked change blocks with the gap named.
  const isListed = omission === '';
  const reviewRead = rules.review && isListed ? readTree(hook, base, tip) : NO_TREE;
  const latest = jobs.findLast((job) => job.tree === reviewRead.tree
    && job.state === 'completed' && job.role === 'diff-reviewer');
  const isReviewMissing = rules.review && latest?.verdict !== 'APPROVE';
  // A second read of the change could use up the hook's time too, so while the review is
  // missing the hunts' own range stays unread and the block asks for the hunts as well.
  const isShared = huntBase === base && rules.review;
  const isHuntRead = hunters > 0 && isListed && !isShared && !isReviewMissing;
  let huntRead = isShared ? reviewRead : NO_TREE;

  if (isHuntRead) {
    huntRead = readTree(hook, huntBase, tip);
  }

  const hunts = jobs.filter((job) => job.tree === huntRead.tree && job.state === 'completed'
    && job.role === 'bug-hunter' && job.verdict === 'DONE');
  const isHuntMissing = hunts.length < hunters;

  if (!isReviewMissing && !isHuntMissing) {
    return pass();
  }

  const missing = [
    ...isReviewMissing ? ['an independent diff review'] : [],
    ...isHuntMissing ? ['two independent bug hunts'] : [],
  ];
  const gap = [...new Set([reviewRead.gap, huntRead.gap])].join('');
  const bases = isReviewMissing && isHuntMissing && huntBase !== base
    ? `base ${ base } for the diff review, base ${ huntBase } for the bug hunts`
    : `base ${ isReviewMissing ? base : huntBase }`;
  // The launch refuses a diff that holds a private path, so the block names each one.
  const held = [...new Set([...isReviewMissing ? paths(numstat) : [],
    ...isHuntMissing ? paths(huntNumstat) : []])].filter(isPrivatePath);
  const next = held.length === 0
    ? `Use the start tool for the current tree (${ bases }). `
      + 'If blocked by limits or evidence, report the gap and stop.'
    : `No review can run while the change holds a private path: ${ held.join(', ') }. `
      + `Take each out of the change and use the start tool (${ bases }), `
      + 'or report the gap and stop.';

  if (isUntold) {
    writeRecord(file, { ...start, uncountedNoticed: true });
  }

  const unreadLine = unreadPaths.length === 0 ? '' : 'New files Orchestra could not read '
    + `within its bounds count as a large change: ${ unreadPaths.join(', ') }. `;

  return { decision: 'block', reason: `Orchestra requires ${ missing.join(' and ') }. ${ gap }${
    omission === '' ? '' : `${ omission } ` }${ unreadLine }${ next }` };
}
