import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { spawnWithInput } from '../../../shared/spawn/spawn-with-input.ts';
import { codexStateRoot } from '../../../shared/store/layout/machine-store.ts';
import { dive } from '../../contextus/research/dive.ts';
import { readLimit } from '../../../shared/settings/read-limit.ts';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { type Fields, field } from '../../../shared/files/read-record.ts';
import { withoutGitVariables } from '../../../shared/git/run-git.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import type { Invocation } from '../register.ts';
import { launchClaude } from '../hybrid/launch-claude.ts';
import { reconnectNative } from '../native-role.ts';
import { readMode } from '../../../shared/settings/read-mode.ts';
import { currentSlot } from './current-slot.ts';
import { isCurrentProposal } from './get-stale-refusal.ts';
import { rebasePatch } from './find-proposals.ts';
import {
  prepareTask, type Prepared, splitQuestions, validateAnswer, validateReturn,
} from '../roles/prepare-task.ts';
import { type Selection, selectWorker } from '../roles/select-worker.ts';
import { isPrivatePath } from '../review/is-private-path.ts';
import { isSameChange } from '../review/is-same-change.ts';
import { readChange } from '../review/read-change.ts';
import { sources } from '../roles/sources.ts';
import {
  type Folder, type Landing, landFolder, type Opened, openFolder, removeFolder,
} from '../worker/job-folder.ts';
import { type Access, type Ending, ISOLATION, openWorker } from '../worker/open-worker.ts';
import { runTurn } from '../worker/run-turn.ts';
import { author } from './observe-proposal.ts';
import { localAnswer } from './observe-tool.ts';
import {
  CAPACITY, endLost, isOrphaned, isPending, type Job, NATIVE_ROLE, recordOpening, reserve, settle,
  snapshot,
} from './ledger.ts';

export type Jobs = Map<string, AbortController>;

// The refusals of readChange that describe the tree it read, as `review/read-change.ts`
// words them.
const CHANGED = new RegExp('^(?:The diff is empty|Untracked files are outside the diff'
  + '|Cannot review an incomplete|Resolve the staged and unstaged gitlink)');
// The parent sandboxes under which a worker may write in a folder of its own.
const WRITING_PARENTS: readonly string[] = ['workspace-write', 'danger-full-access'];
// Tells the session, above the patch of a preview, what to do in place of applying it.
const PREVIEW_NOTE = 'Do not apply this patch. Settle the questions, then start one job for the '
  + 'whole part.';
// Claude's answer took a launch and stays readable once its sources change.
const STALE_ANSWER = 'The sources changed since Claude read them, or cannot be read. Check each '
  + 'point against them';
const STALE_PATCH = 'The sources changed since Claude read them. Do not apply this patch. Start '
  + 'again if the change still matters';
// Git's usual limit for a run, doubled for a check-ignore of many paths.
const IGNORE_TIMEOUT_MS = 10000;
// The names of a build's or an install's output, tens of thousands of files.
const IGNORE_OUTPUT_BYTES = 64 * 1024 * 1024;
// The names a note of the result holds before it counts the rest.
const NAMED_FILES = 10;

// The worker's opener is a parameter for the tests, which fake the worker.
export async function dispatch(
  request: Invocation, jobs: Jobs, open = openWorker,
): Promise<Fields> {
  const { args, name, runtime } = request;
  const directory = join(runtime, 'orchestra');

  if (name === 'dive' || (typeof args.id === 'string' && args.id.startsWith('dive-'))) {
    return dive(request, jobs);
  }

  if (name === 'start') {
    return launch(request, jobs, open);
  }

  if (!['status', 'result', 'cancel', 'reconnect'].includes(name)) {
    throw new Error('Unknown Orchestra operation');
  }

  endLost(directory);

  const id = field(args, 'id');
  const find = () => snapshot(directory).jobs.find((job) => job.id === id);
  const controller = jobs.get(id);

  if (name === 'cancel' && find() !== undefined) {
    controller?.abort();
  }

  const deadline = performance.now() + (name === 'result' ? 2500 : 0);
  let job = find();

  if (name === 'reconnect' && job?.role === NATIVE_ROLE && isPending(job)) {
    await reconnectNative(request, job);
    job = find();
  }

  while (job !== undefined && isPending(job) && performance.now() < deadline) {
    await wait(40);
    job = find();
  }

  if (job === undefined) {
    throw new Error('No such job in this session');
  }

  if (isPending(job) && controller === undefined && job.pid !== undefined) {
    // A controller that is gone does not show that its worker ended, so the job stays
    // pending and keeps its launch, its capacity, its paths and its work slot.
    if (job.state !== 'unknown' && isOrphaned(job)) {
      settle(directory, id, { generation: job.generation, state: 'unknown' });
    }

    return {
      id, state: 'unknown', detail: 'Verify the original controller before recovery',
      ...folderReply(job),
    };
  }

  if (job.role === 'claude' && job.state === 'completed' && !isCurrentAnswer(request, job)) {
    return { id, state: 'stale', use: job.use,
      detail: job.use === 'hands' ? STALE_PATCH : STALE_ANSWER,
      ...name === 'result' ? { text: returnedText(request, job) } : {} };
  }

  const isReview = job.verdict !== undefined && ['diff-reviewer', 'bug-hunter'].includes(job.role);

  if (isReview && job.review === undefined && !isCurrent(request, job)) {
    // The findings of a REWORK stay open after the tree changed, as after a commit.
    return { id, state: 'stale', detail: 'The reviewed tree changed. Request a new review',
      ...name === 'result' && job.verdict === 'REWORK' ? { text: job.text } : {} };
  }

  return {
    id, state: job.state, role: job.role, verdict: job.verdict, selection: job.selection,
    ...job.use === undefined ? {} : { use: job.use, proposalFolder: job.proposalFolder },
    ...job.modelFallback === undefined ? {} : { modelFallback: job.modelFallback },
    text: name === 'result' ? returnedText(request, job) : undefined, shortened: job.shortened,
    ...name === 'result' && job.preview !== undefined
      ? { preview: `${ PREVIEW_NOTE }\n${ job.preview }` } : {},
    ...folderReply(job),
  };
}

// Whether the files or the diff a Claude answer rests on are as Claude read them. A diff that
// cannot be read shows nothing, and the answer comes back with the warning.
function isCurrentAnswer(request: Invocation, job: Job): boolean {
  if (job.use === 'bug-hunt') {
    try {
      return isCurrent(request, job);
    } catch {
      return false;
    }
  }

  return job.paths === undefined || job.paths.length === 0
    || isCurrentProposal(projectIdentity(request.initial, request.env).directory, job);
}

// Keep checkout-relative paths in the ledger for attribution, but the patch tool applies
// the text at the session's initial directory.
function returnedText({ initial, env }: Invocation, job: Job): string | undefined {
  return job.use === 'hands' && job.verdict === 'PROPOSAL' && job.text !== undefined
    ? rebasePatch(job.text, projectIdentity(initial, env).directory, initial) : job.text;
}

// The folder a job recorded, while it is on disk, and, once the job completed with commits,
// the command that lands them in the main checkout without committing.
function folderReply(job: Job): Fields {
  const { folder } = job;

  if (folder === undefined || !existsSync(folder.root)) {
    return {};
  }

  const { tree, git, branch, onto, base, head, commits, replay } = folder;
  const hasCommits = (commits?.length ?? 0) > 0;
  const paths = replay !== undefined && 'paths' in replay ? replay.paths : job.paths;

  return {
    folder: { tree, git, branch, base, head, commits },
    ...job.role !== 'runner' && job.state === 'completed' && head !== undefined && hasCommits
      && paths !== undefined && paths.length > 0 && (replay === undefined || 'paths' in replay)
      && /^[0-9a-f]{40,64}$/.test(base) && /^[0-9a-f]{40,64}$/.test(head)
      ? { land: `${ destinationCheck(onto) }${ landingCommand(base, head, paths) }` } : {},
  };
}

// The person can switch the checkout while a worker runs, and two branches at one base pass
// every comparison with it. A branch name may hold a quote, never a line break.
function destinationCheck(onto: string | undefined): string {
  return onto === undefined ? '' : `onto='${ onto.replaceAll("'", "'\\''") }' && `
    + '{ [ "$(git symbolic-ref --quiet HEAD)" = "$onto" ] || { printf '
    + "'yapus orchestra: this landing is for %s, and the checkout is not on it; switch to it, "
    + "or set onto to what git symbolic-ref HEAD prints to land here\\n' "
    + '"${onto:-a detached HEAD}" >&2; false; }; } && ';
}

// Check the index and checkout at replay time. A rename must never redirect the pick.
function landingCommand(base: string, head: string, paths: readonly string[]): string {
  const names = paths.map((path) => path.replaceAll("'", "'\\''"));
  const scope = names.map((name) => `':(top,literal)${ name }'`).join(' ');
  // Git diff excludes untracked entries, including ignored files and dangling links.
  const destinations = names.map((name) => {
    const path = `"$root"/'${ name }'`;
    const parents = Array.from(name.matchAll(/\//g), ({ index }) => {
      const parent = `"$root"/'${ name.slice(0, index) }'`;

      return `[ ! -L ${ parent } ] && { [ ! -e ${ parent } ] || [ -d ${ parent } ]; } && `;
    }).join('');

    return `{ git cat-file -e '${ base }:${ name }' 2>/dev/null || `
      + `{ ${ parents }[ ! -e ${ path } ] && [ ! -L ${ path } ]; }; }`;
  }).join(' && ');
  const diff = 'git diff --quiet --no-ext-diff --no-textconv --ignore-submodules=none';
  const against = `${ base } -- ${ scope }`;

  return `root=$(git rev-parse --show-toplevel) && ${ destinations } && `
    + `${ diff } --cached ${ against } && ${ diff } ${ against } && `
    + `git cherry-pick --no-commit -Xno-renames ${ base }..${ head }`;
}

// A diff whose tree can no longer be reviewed, such as one a commit emptied, shows no
// current tree; a Git run that fails or runs out of time shows nothing and throws on.
function isCurrent(request: Invocation, job: Job): boolean {
  try {
    return isSameChange(job, readChange(request.initial, request.env, job.base));
  } catch (error) {
    if (CHANGED.test(getFirstLine(error))) {
      return false;
    }

    throw error;
  }
}

function launch(request: Invocation, jobs: Jobs, open: typeof openWorker): Fields {
  const { args, env, call, runtime } = request;
  const directory = join(runtime, 'orchestra');

  const mode = readMode(codexStateRoot(env), request.session);

  if (mode.kind !== 'value' || mode.value === 'off') {
    throw new Error('Orchestra disabled. Check the switch before launching');
  }

  const setting = readLimit(codexStateRoot(env), request.session);

  if (setting.kind === 'invalid' || !Number.isSafeInteger(setting.value)) {
    throw new Error('Invalid launch limit');
  }

  if (args.finishItem !== undefined && args.role !== 'diff-reviewer') {
    throw new Error('Use finishItem only with diff-reviewer');
  }

  const direct = localAnswer(request, directory);

  if (direct !== undefined) {
    return direct;
  }

  const limit = setting.value;

  if (args.role === 'claude') {
    return launchClaude(request, jobs, limit);
  }

  const task = prepareTask(request);
  const { role, change } = task;

  // The task carries the text of its paths to a worker, both sides of a rename among them.
  const held = change.paths.filter(isPrivatePath);

  if (held.length > 0) {
    throw new Error(`Do not send private state or credential files to a worker: ${
      held.join(', ') }`);
  }

  const selection = selectWorker(request, role);
  const slot = currentSlot(request);
  const generation = slot?.generation ?? 1;
  const admission = reserve(directory, {
    call, role, selection, limit, capacity: CAPACITY, generation, tree: change.tree,
    paths: change.paths,
    ...task.review === undefined ? {} : { review: task.review },
    ...change.content === undefined ? {} : { content: change.content },
    ...slot === undefined ? {} : { slot },
    ...role === 'diff-reviewer' ? author(directory, change.paths, request) : {},
    ...change.planDigest === undefined ? {} : {
      planDigest: change.planDigest, plan: field(args, 'plan'),
    },
    ...typeof args.slice === 'string' ? { slice: args.slice } : {},
    ...typeof args.base === 'string' ? { base: args.base } : {},
  });
  const { id, kind } = admission;

  if (kind === 'reserved') {
    const controller = new AbortController();

    jobs.set(id, controller);

    const work = { id, directory, generation, controller, selection, open };

    void execute(request, task, work).catch((error: unknown) => {
      process.stderr.write(`Orchestra job state unresolved. ${ getFirstLine(error) }\n`);
    }).finally(() => jobs.delete(id));
  }

  return { id, state: kind };
}

interface Work {
  readonly id: string;
  selection: Selection;
  readonly directory: string;
  readonly generation: number;
  readonly controller: AbortController;
  readonly open: typeof openWorker;
}

// A worker's turn as the job runs it: the brief, the access and the verdict of an answer, which
// throws when the answer does not finish the job.
interface Turn extends Pick<Prepared,
  'role' | 'instructions' | 'input' | 'structured' | 'timeout' | 'webSearch'> {
  readonly access?: Access;
  readonly judge: (answer: string) => string;
  // Runs once the worker is verified, before its first turn.
  readonly opened?: () => void;
}

interface Run {
  readonly state: 'completed' | 'failed' | 'cancelled';
  // The answer, or the first line of the error the job ended on.
  readonly text: string;
  readonly verdict: string;
  readonly isShortened: boolean;
  readonly hasRun: boolean;
  readonly error?: unknown;
}

// A task with a folder brief runs in a folder of its own when its start can be verified, and
// falls back otherwise; any other task gets a read-only worker.
async function execute(
  request: Invocation,
  task: Prepared,
  work: Work,
): Promise<void> {
  const { writing } = task;

  if (writing === undefined) {
    await propose(request, task, work);

    return;
  }

  const start = startFolder(request, task, work);

  if ('reason' in start) {
    await fallBack(request, task, { ...work, fallbackReason: start.reason });

    return;
  }

  const { folder } = start;
  const { id, directory, generation } = work;
  const run = await runWorker(request, {
    ...task, ...writing, access: start.access, judge(answer) {
      const word = validateReturn(answer);

      if (word === '') {
        throw new Error('Incomplete answer. Open the return with DONE, PARTIAL, QUESTIONS '
          + 'or BLOCKED');
      }

      return word;
    }, opened() {
      if (!recordOpening(directory, id, { generation, folder })) {
        throw new Error('Lost job ownership');
      }
    },
  }, work);

  if (run.state === 'failed' && run.error instanceof Error && run.error.cause === ISOLATION) {
    clear(request, folder, work);
    await fallBack(request, task, { ...work, fallbackReason: run.text });

    return;
  }

  land(request, { task, folder, run }, work);
}

// Status runs an executable with its arguments. Keep shell operators inside that check.
function parentCheck(command: unknown): string {
  if (typeof command !== 'string') {
    return '<command>';
  }

  return /^[a-zA-Z0-9_./ -]+$/.test(command) ? command
    : `sh -c '${ command.replaceAll("'", "'\\''") }'`;
}

// The read-only proposal route of a builder or finisher in the same reservation, or the
// failure that sends a runner's check to the parent.
async function fallBack(
  request: Invocation, task: Prepared, work: Work & { readonly fallbackReason: string },
): Promise<void> {
  const { id, directory, generation, fallbackReason } = work;

  if (!recordOpening(directory, id, { generation, fallbackReason })) {
    throw new Error('Lost job ownership');
  }

  if (task.writing?.fallback === 'parent-check') {
    settle(directory, id, {
      generation, state: 'failed', text: 'Isolation unverified. Run the check in the parent '
        + `with $orchestra:status run -- ${ parentCheck(request.args.command) }`,
    });

    return;
  }

  await propose(request, task, work);
}

async function propose(request: Invocation, task: Prepared, work: Work): Promise<void> {
  const { id, directory, generation } = work;
  const run = await runWorker(request, {
    ...task, judge(answer) {
      const decision = validateAnswer(task, answer);

      // The finish check judges currency against the snapshot reserved at start.
      if (decision === '' || (task.review === undefined
        && prepareTask(request).change.tree !== task.change.tree)) {
        throw new Error('Incomplete answer or changed worktree');
      }

      return decision;
    },
  }, work);

  const isAsking = task.writing?.fallback === 'proposal' && run.verdict === 'QUESTIONS';

  settle(directory, id, run.state === 'completed' ? {
    generation, state: run.state, ...isAsking ? splitQuestions(run.text) : { text: run.text },
    verdict: run.verdict, shortened: run.isShortened,
  } : { generation, state: run.state, text: run.text });
}

// The job's folder at the base and the access its worker gets, or a reason when the parent may
// not write, the folder is refused, a named path differs between the main checkout and the
// base, or a path the check needs cannot be resolved; a folder made here is then cleared.
function startFolder(
  request: Invocation, task: Prepared, work: Work,
): { readonly folder: Folder; readonly access: Access } | { readonly reason: string } {
  const { initial, env, args } = request;

  if (!WRITING_PARENTS.includes(request.mode)) {
    return { reason: `Parent permissions: ${ request.mode }` };
  }

  let opened: Opened;

  // A workers folder that cannot be made refuses the folder as a refused clone does.
  try {
    opened = openFolder({
      initial, env, directory: work.directory, job: work.id, role: task.role,
      ...typeof args.base === 'string' ? { base: args.base } : {},
    });
  } catch (error) {
    return { reason: getFirstLine(error) };
  }

  if (opened.kind === 'refused') {
    return opened;
  }

  const { folder } = opened;

  try {
    // The brief holds the main checkout's text of the named paths, which the folder must hold.
    if (task.change.paths.length > 0
      && sources(folder.tree, task.change.paths, true).tree !== task.change.tree) {
      throw new Error('The named paths differ from the base');
    }

    const project = projectIdentity(initial, env);

    if (!project.git) {
      throw new Error('Cannot resolve the shared Git directory');
    }

    const workers = dirname(folder.root);
    const others = readdirSync(workers).filter((name) => name !== basename(folder.root))
      .map((name) => join(workers, name));

    // The tree's on-disk path is both the worker's folder and the key Codex keeps its trust by.
    return { folder, access: {
      kind: 'folder', cwd: realpathSync.native(folder.tree), roots: [folder.git],
      tmp: folder.tmp,
      kept: [...new Set([project.directory, project.primary, project.common])], siblings: others,
    } };
  } catch (error) {
    clear(request, folder, work);

    return { reason: getFirstLine(error) };
  }
}

// Removes a folder whose job left nothing in it; one it cannot read stays where it is.
function clear(request: Invocation, folder: Folder, work: Work): void {
  const { initial, env } = request;

  try {
    removeFolder(folder, undefined, { directory: work.directory, initial, env });
  } catch {
    // A folder that cannot be read is kept, and nothing in it is lost.
  }
}

interface Ended {
  readonly task: Prepared;
  readonly folder: Folder;
  readonly run: Run;
}

// Reads the job's work in the main repository, judges it, keeps a folder that holds anything
// and names it in the job's text, then settles the job.
function land(request: Invocation, ended: Ended, work: Work): void {
  const { task, folder, run } = ended;
  const { id, directory, generation } = work;
  const { initial, env } = request;
  let landing: Landing | undefined;
  const notes: string[] = [];

  try {
    landing = landFolder(folder, initial, env);
  } catch (error) {
    notes.push(`Cannot read the work in ${ folder.root }: ${ getFirstLine(error) }`);
  }

  const ignored = ignoredPaths(request, landing?.untracked ?? []);
  const ignoredNames = new Set(ignored);
  const left = landing?.left.filter((path) => !ignoredNames.has(path)) ?? [];
  const judged = judge(ended, landing, left);

  if (landing !== undefined) {
    try {
      removeFolder(folder, landing, { directory, initial, env });
    } catch {
      // A folder that cannot be removed is kept and named below.
    }
  }

  const isKept = existsSync(folder.root);

  if (isKept) {
    notes.push(`Kept the folder ${ folder.root }`);
  }

  if (isKept && landing !== undefined) {
    notes.push(`Commits over ${ folder.base }: ${ String(landing.commits.length) }`,
      ...left.length > 0 ? [`Uncommitted: ${ left.join(', ') }`] : []);
  }

  if (ignored.length > 0) {
    notes.push(`Ignored by the main checkout and not taken: ${ nameFirst(ignored) }`);
  }

  if (run.hasRun && task.writing?.fallback === 'parent-check') {
    notes.push(`Ran at commit ${ folder.base }`);
  }

  const text = [...judged.problems, run.text, ...notes].join('\n\n');
  const kept = { folder: isKept ? { ...folder, ...landing } : undefined };

  settle(directory, id, judged.state === 'completed' ? {
    generation, state: judged.state, text, verdict: judged.verdict, shortened: run.isShortened,
    ...kept,
  } : { generation, state: judged.state, text, ...kept });
}

interface Judged {
  readonly state: Run['state'];
  readonly verdict: string;
  readonly problems: readonly string[];
}

// A job whose commits change a path it was not given fails, whatever its return, a runner's
// any commit among them; a builder's or finisher's DONE counts as COMMITTED only with a commit
// over the base and nothing left uncommitted, and fails otherwise; any other completed return
// keeps its word, and work that cannot be read fails the job.
function judge(ended: Ended, landing: Landing | undefined, left: readonly string[]): Judged {
  const { task, run } = ended;

  if (run.state !== 'completed') {
    return { state: run.state, verdict: '', problems: [] };
  }

  if (landing === undefined) {
    return { state: 'failed', verdict: '', problems: [] };
  }

  if ('reason' in landing.replay) {
    return { state: 'failed', verdict: '', problems: [landing.replay.reason] };
  }

  const outside = landing.replay.paths.filter((path) => !task.change.paths.includes(path));
  const changed = outside.length > 0 ? [`Changed outside the named paths: ${ outside.join(', ') }`]
    : [];

  if (task.role === 'runner' && landing.commits.length > 0) {
    return { state: 'failed', verdict: '', problems: ['Runner made a commit', ...changed] };
  }

  if (task.writing?.fallback !== 'proposal' || run.verdict !== 'DONE') {
    return changed.length > 0 ? { state: 'failed', verdict: '', problems: changed }
      : { state: 'completed', verdict: run.verdict, problems: [] };
  }

  const problems = [
    ...changed,
    ...landing.commits.length === 0 ? ['No commit over the base'] : [],
    ...left.length > 0 ? [`Left uncommitted: ${ left.join(', ') }`] : [],
  ];

  return problems.length > 0 ? { state: 'failed', verdict: '', problems }
    : { state: 'completed', verdict: 'COMMITTED', problems };
}

function nameFirst(paths: readonly string[]): string {
  const rest = paths.length - NAMED_FILES;

  return rest > 0
    ? `${ paths.slice(0, NAMED_FILES).join(', ') } and ${ String(rest) } more` : paths.join(', ');
}

// The leftovers the main checkout's own ignore rules cover, such as a check's build output,
// read in the main repository: a rule the worker wrote in its folder decides nothing, and a
// path the main index tracks is no ignored file. Not runGit, whose literal pathspecs
// check-ignore refuses; a run that fails counts none as ignored.
function ignoredPaths(request: Invocation, left: readonly string[]): string[] {
  if (left.length === 0) {
    return [];
  }

  try {
    const { directory } = projectIdentity(request.initial, request.env);
    const read = spawnWithInput('git', ['check-ignore', '--stdin', '-z'], {
      cwd: directory, env: withoutGitVariables(request.env), input: left.join('\0'),
      encoding: 'utf8', timeout: IGNORE_TIMEOUT_MS, maxBuffer: IGNORE_OUTPUT_BYTES,
    });

    return read.error === undefined && (read.status === 0 || read.status === 1)
      ? read.stdout.split('\0').filter((path) => path !== '') : [];
  } catch {
    return [];
  }
}

async function runWorker(request: Invocation, turn: Turn, work: Work): Promise<Run> {
  const { id, directory, generation, controller } = work;
  const { signal } = controller;
  let isShortened = false;
  let hasRun = false;
  let verdict = '';
  // The state the worker ended in, which a cancel arriving after that leaves as it is.
  const end: { state?: Ending } = {};

  try {
    const title = ({ model, effort }: Selection) =>
      `orchestra:${ turn.role } ${ id.slice(0, 8) } · ${ model } · ${ effort }`;
    const text = await runTurn(request, {
      ...turn, selection: work.selection, signal,
      title: title(work.selection),
      accept(answer) {
        signal.throwIfAborted();
        verdict = turn.judge(answer);
      }, onShorten() {
        isShortened = true;
      }, started(thread) {
        turn.opened?.();

        if (!settle(directory, id, { generation, state: 'running', thread })) {
          throw new Error('Lost job ownership');
        }
      }, turnStarted() {
        hasRun = true;
      }, ended(state) {
        end.state = state;
      },
    }, (parent, opening, notify) => work.open(parent, {
      ...opening, onFallback(selection) {
        const modelFallback = {
          model: work.selection.model, reason: 'Model or effort unavailable',
        };

        if (!recordOpening(directory, id, { generation, selection, modelFallback })) {
          throw new Error('Lost job ownership');
        }

        // A folder failure may retry the job as a proposal in this reservation.
        work.selection = selection;

        return title(selection);
      },
    }, notify));

    return { state: 'completed', text, verdict, isShortened, hasRun };
  } catch (error) {
    const isCancelled = end.state === undefined ? signal.aborted : end.state === 'cancelled';

    return {
      state: isCancelled ? 'cancelled' : 'failed', text: getFirstLine(error), verdict: '',
      isShortened, hasRun, error,
    };
  }
}
