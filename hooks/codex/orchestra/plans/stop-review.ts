import { createHash } from 'node:crypto';
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { readRecord, type Fields } from '../../../shared/files/read-record.ts';
import { hashText } from '../../../shared/files/hash-text.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { type GitRun, runGit } from '../../../shared/git/run-git.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { sumLines } from '../../../shared/orchestra/sum-lines.ts';
import { readBugHunt } from '../../../shared/settings/read-bug-hunt.ts';
import { projectDirectory, codexStateRoot } from '../../../shared/store/layout/machine-store.ts';
import type { Hook } from '../../session/read-hook.ts';
import { type Job, snapshot } from '../jobs/ledger.ts';
import { isPrivatePath } from '../review/is-private-path.ts';
import { isSameChange } from '../review/is-same-change.ts';
import { type Change, readChange } from '../review/read-change.ts';
import { type Policy, policy } from './policy.ts';
import { readSessionCommits, reviewBase } from './review-base.ts';

const STATUS = ['status', '--porcelain=v2', '-z', '--no-renames', '--untracked-files=all',
] as const;
const UNTRACKED = '? ';
const NEWLINE = 10;

// What a stop reads of one new file and of all of them. A file past either bound counts
// as UNREAD_LINES, past every line threshold of the policy, so it asks for the review.
const FILE_READ_BYTES = 1024 * 1024;
const STOP_READ_BYTES = 4 * FILE_READ_BYTES;
const UNREAD_LINES = Number.MAX_SAFE_INTEGER;
// The places of a REWORK that a notice names.
const PLACES = 5;
const UNCOVERED = 'Orchestra stop review is off for this session. The tree held uncommitted '
  + 'changes before Orchestra saw it. Request reviews through the start tool, or commit and '
  + 'start a new session.';

type Git = (args: readonly string[]) => GitRun;

// What a review must match, absent when the change cannot be read whole, with the gap.
interface Read {
  readonly change?: Change;
  readonly gap: string;
}

const UNREAD: Read = { gap: '' };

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
  const records = join(projectDirectory(home, project), 'slices');

  if (!existsSync(records)) {
    return [];
  }

  return readdirSync(records, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.json'))
    .map((name) => readRecord(join(records, name)).commit);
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

// The change from base that a review matches, or the gap that keeps Git from reading it whole.
function readWhole(hook: Hook, base: string, tip: string): Read {
  try {
    return { change: readChange(hook.initial, hook.env, base === tip ? undefined : base),
      gap: '' };
  } catch (error) {
    // No review can match a diff that cannot be read whole, so the block names its gap.
    return { gap: `${ getFirstLine(error) }. ` };
  }
}

// Whether a finished job of the role read this change. An answer on another content, also one
// with the same line counts, never covers it.
function covers(job: Job, role: string, change: Change | undefined): boolean {
  return change !== undefined && job.role === role && job.state === 'completed'
    && isSameChange(job, change);
}

// The path:line places a REWORK names.
function placesOf({ text = '' }: Job): string[] {
  return text.split('\n').slice(1).flatMap((line) =>
    /^(.+?:[1-9]\d*) /.exec(line)?.[1] ?? []);
}

// Whether a REWORK stands: no later APPROVE read every file its findings name and the change
// still touches, so an APPROVE of another part of the change leaves the repair owed.
function isReworkOpen(jobs: readonly Job[], touched: readonly string[]): boolean {
  const reviews = jobs.filter((job) => job.role === 'diff-reviewer' && job.state === 'completed');

  return reviews.some((rework, index) => {
    const files = placesOf(rework).map((place) => place.slice(0, place.lastIndexOf(':')))
      .filter((path) => touched.includes(path));

    return rework.verdict === 'REWORK' && !reviews.slice(index + 1).some((job) =>
      job.verdict === 'APPROVE' && files.every((path) => job.paths?.includes(path) === true));
  });
}

// The places of a REWORK, for the person, with the job that holds the findings.
function findings(job: Job): string {
  const places = placesOf(job);
  const more = places.length > PLACES ? ` and ${ String(places.length - PLACES) } more` : '';

  return `REWORK on ${ places.slice(0, PLACES).join(', ') }${ more } (job ${ job.id })`;
}

// What tells a change from another that needs the same reviews: its base and what each path it
// touches holds now, staged, committed or not tracked yet. A file past the read bounds, and a
// path that is no file, stand by their size and time.
function changeKey(root: string, base: string, touched: readonly string[]): string {
  let left = STOP_READ_BYTES;
  const marks = [...new Set(touched)].sort().map((path) => {
    const file = join(root, path);
    const entry = lstatSync(file, { throwIfNoEntry: false });
    const bytes = entry?.isFile() === true && entry.size <= Math.min(FILE_READ_BYTES, left)
      ? readBounded(file, entry.size) : undefined;

    left -= bytes?.length ?? 0;

    return [path, entry?.mode, bytes === undefined ? stamp(root, path)
      : createHash('sha256').update(bytes).digest('hex')];
  });

  return hashText(JSON.stringify([base, marks]));
}

// Whether the session was already asked for each missing review of this very change.
function wasAsked(asked: unknown, change: string, missing: readonly string[]): boolean {
  if (!isRecord(asked) || !Array.isArray(asked.reviews)) {
    return false;
  }

  const reviews: readonly unknown[] = asked.reviews;

  return asked.change === change && missing.every((review) => reviews.includes(review));
}

// The reviews the policy asks for a change of these numstat records; isOwed when an earlier
// state of it was reviewed and not approved.
function rulesOf(numstat: string, isHunt: boolean, isOwed: boolean): Policy {
  const entries = numstat.split('\0').filter(Boolean);
  const lines = entries.reduce((total, entry) => {
    const [added, deleted] = entry.split('\t');

    return added === '-' ? total : total + Number(added) + Number(deleted);
  }, 0);

  return policy({
    files: entries.length, modules: 1, slices: 1, changed: lines, checks: 1, decided: true,
    code: sumLines(numstat), failures: 0, bugHunt: isHunt, risk: isOwed,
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
    writeRecord(file, { revision: head.stdout.trim(), time: Math.floor(Date.now() / 1000),
      ...baseline(git, initial, env) });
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
  const commits = readSessionCommits(git, revision,
    typeof start.time === 'number' ? start.time : 0);
  const base = reviewBase(commits, sliceCommits(home, project.id));
  const hunt = readBugHunt(codexStateRoot(env), session);
  const isHunt = hunt.kind === 'value' && hunt.value === 'on';
  // The diff review starts past the finished slices. The bug hunts count the session's whole
  // change, as Claude Code's hunt counts every slice of a plan.
  const huntBase = isHunt ? reviewBase(commits) : base;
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
  const told: Fields = isUntold ? { uncountedNoticed: true } : {};
  // Lets the turn end. A notice reaches the person alone and costs no model request.
  const pass = (notice = ''): Fields | undefined => {
    const message = [notice, isUntold ? omission : ''].filter((part) => part !== '').join(' ');

    if (isUntold) {
      writeRecord(file, { ...start, ...told });
    }

    return message === '' ? undefined : { systemMessage: message };
  };
  const numstat = diff + untrackedRows;
  const huntNumstat = huntDiff + untrackedRows;
  const jobs = snapshot(directory).jobs.filter((job) => job.review === undefined);
  // A repair is read whatever its size, until an APPROVE closes each REWORK.
  const rules = rulesOf(numstat, isHunt, isReworkOpen(jobs, paths(numstat)));
  const hunters = huntBase === base ? rules.hunters
    : rulesOf(huntNumstat, isHunt, false).hunters;

  if (!rules.review && hunters === 0) {
    return pass();
  }

  const tip = head.stdout.trim();
  // After a failed listing no review can match, and a second listing could use up the
  // hook's time, so the tracked change blocks with the gap named.
  const isListed = omission === '';
  const reviewRead = rules.review && isListed ? readWhole(hook, base, tip) : UNREAD;
  const review = jobs.findLast((job) => covers(job, 'diff-reviewer', reviewRead.change)
    && (job.verdict === 'APPROVE' || job.verdict === 'REWORK'));
  // A REWORK answers the request, and asking again would only have the same change read again.
  // It approves nothing: the person reads at each stop that the findings are open.
  const isReviewMissing = rules.review && review === undefined;
  // A second read of the change could use up the hook's time too, so while the review is
  // missing the hunts' own range stays unread and the block asks for the hunts as well.
  const isShared = huntBase === base && rules.review;
  const isHuntRead = hunters > 0 && isListed && !isShared && !isReviewMissing;
  let huntRead = isShared ? reviewRead : UNREAD;

  if (isHuntRead) {
    huntRead = readWhole(hook, huntBase, tip);
  }

  const hunts = jobs.filter((job) => covers(job, 'bug-hunter', huntRead.change)
    && job.verdict === 'DONE');
  const isHuntMissing = hunts.length < hunters;
  const missing = [
    ...isReviewMissing ? ['an independent diff review'] : [],
    ...isHuntMissing ? ['two independent bug hunts'] : [],
  ];
  const gap = [...new Set([reviewRead.gap, huntRead.gap])].join('');
  const change = changeKey(project.directory, `${ base } ${ huntBase }`, paths(huntNumstat));
  const isOpen = review?.verdict === 'REWORK';

  if (missing.length === 0 || wasAsked(start.asked, change, missing)) {
    const notice = [
      ...isOpen || isReviewMissing ? ['No APPROVE covers this change.'] : [],
      ...isOpen ? [`Its review returned ${ findings(review) }.`] : [],
      ...missing.length > 0
        ? [`Asked for and not finished: ${ missing.join(' and ') }.`, gap.trimEnd()] : [],
    ].filter((part) => part !== '');

    return pass(notice.length === 0 ? '' : `Orchestra: ${ notice.join(' ') }`);
  }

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

  writeRecord(file, { ...start, ...told, asked: { change, reviews: missing } });

  const unreadLine = unreadPaths.length === 0 ? '' : 'New files Orchestra could not read '
    + `within its bounds count as a large change: ${ unreadPaths.join(', ') }. `;

  return { decision: 'block', reason: `Orchestra requires ${ missing.join(' and ') }. ${ gap }${
    omission === '' ? '' : `${ omission } ` }${ unreadLine }${ next }` };
}
