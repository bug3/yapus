import { lstatSync, realpathSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { readCd, UNKNOWN_CD, type Cd } from '../../../../gates/gh/calls/read-cd.ts';
import {
  splitCommands,
  type RedirectionTarget,
  type Split,
  type Word,
} from '../../../../gates/gh/shell/split-commands.ts';
import type { RunState } from '../../state/read-run-state.ts';
import type { RefuseRow, SkipRow } from '../../state/run-row-kinds.ts';
import { findPathWrites, type PathWrite } from './find-path-writes.ts';
import { getCredentialsSkip, isCredentialPath } from './get-credentials-skip.ts';
import { getMoneySkip } from './get-money-skip.ts';
import { getOthersSkip } from './get-others-skip.ts';
import { guardReasons } from './guard-reasons.ts';
import {
  getInsidePath,
  GIT_DIRECTORY,
  listBackupPaths,
  listGitCleanPaths,
  type GitPlace,
} from './list-backup-paths.ts';
import {
  CURRENT_DIRECTORY,
  GIT_VALUED_OPTIONS,
  readCommand,
  readOperands,
  readSubcommand,
  type Command,
  type Subcommand,
} from './read-command.ts';
import { readExtractTarget } from './read-extract-target.ts';
import {
  EXPANSION,
  resolvePathWord,
  toFullRealPath,
  toRealPath,
} from './resolve-path-word.ts';

// The guard's answer to a step: let it run; skip it, with the command the
// person may run later; copy these files first and let it run; or refuse it
// for want of a backup, with a reason that names the retry when one exists.
export type GuardVerdict =
  | { readonly kind: 'pass' }
  | {
    readonly kind: 'skip';
    readonly guard: SkipRow['guard'];
    readonly reason: string;
    readonly command: string;
  }
  | { readonly kind: 'backup'; readonly paths: readonly string[] }
  | {
    readonly kind: 'refuse';
    readonly guard: RefuseRow['guard'];
    readonly cause: RefuseRow['cause'];
    readonly reason: string;
  };

// Where a Bash command runs: the absolute directory it starts in, the home
// directory, the environment for git, and the run it runs in.
export interface GuardContext {
  readonly cwd: string;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly run: Pick<RunState, 'projectRoot' | 'billing' | 'nestedSessions'>;
}

interface Place extends GitPlace {
  readonly line: string;
  readonly home: string;
  readonly run: GuardContext['run'];
}

// A path a write lands on, and whether a file there can be copied: a link
// whose end cannot be read keeps its own path for the checks and has none.
interface Landing {
  readonly path: string;
  readonly isBackedUp: boolean;
}

type Resolved =
  | { readonly kind: 'paths'; readonly landings: readonly Landing[] }
  | { readonly kind: 'hidden'; readonly word: string };

const PASS: GuardVerdict = { kind: 'pass' };
const GIT = 'git';
const CLEAN = 'clean';
// A pathspec with magic, which the dry run, whose pathspecs are literal,
// would not read; and the options of git that change how pathspecs read,
// which clash with literal ones.
const PATHSPEC_MAGIC = ':';
const PATHSPEC_OPTIONS: readonly string[] = [
  '--glob-pathspecs', '--noglob-pathspecs', '--icase-pathspecs', '--literal-pathspecs',
];
// An exclude of git clean (`-e x`, `-fde x`, `--exclude=x`), whose pattern the
// shell may split into paths the dry run does not see.
const CLEAN_EXCLUDE = /^(?:--exclude(?:=|$)|-[dfinqxX]*e)/u;
// A variable before git that sends it to another repository or changes how
// its pathspecs read, which the dry run would not see.
const GIT_ASSIGNMENT = /^GIT_[A-Za-z0-9_]*=/u;
const READ_OPERATOR = '<';
const APPEND_OPERATORS: readonly string[] = ['>>', '&>>'];

// The guard's verdict on a Bash command of a run, read from its literal
// words (W6): a step that sends a change off the machine, spends money or
// touches credentials is skipped; a path that is no literal word, a critical
// path, or an extraction over files no restore point holds is refused; a
// file outside the project root or one git does not track is copied before a
// command removes or replaces it. The first skip or refusal answers for the
// whole line, command by command in the order written, each command's
// redirections before it. A git run that fails throws.
export function getBashVerdict(command: string, context: GuardContext): GuardVerdict {
  const split = splitCommands(command);

  if ('failure' in split) {
    return refuse('not-literal', guardReasons.unreadable(split.failure));
  }

  const place: Place = {
    line: command,
    home: toFullRealPath(context.home),
    projectRoot: toFullRealPath(context.run.projectRoot),
    env: context.env,
    run: context.run,
  };
  const cwds = getCwds(split, toFullRealPath(context.cwd));
  const paths: string[] = [];
  const judgments = cwds.flatMap((cwd, index) => [
    ...split.redirections.filter(({ command: at }) => at === index)
      .map((target) => () => judgeRedirection(target, cwd, place)),
    ...split.commands.slice(index, index + 1)
      .map((words) => () => judgeCommand(words, cwd, place)),
  ]);

  for (const judge of judgments) {
    const verdict = judge();

    if (verdict.kind === 'skip' || verdict.kind === 'refuse') {
      return verdict;
    }

    if (verdict.kind === 'backup') {
      paths.push(...verdict.paths);
    }
  }

  return paths.length === 0 ? PASS : { kind: 'backup', paths: [...new Set(paths)] };
}

function judgeCommand(
  words: readonly Word[],
  cwd: string | undefined,
  place: Place,
): GuardVerdict {
  const program = readCommand(words);

  if (program === undefined) {
    return PASS;
  }

  const skipped = findSkip(program, place);

  if (skipped !== undefined) {
    return skipped;
  }

  const clean = program.name === GIT ? readSubcommand(program, GIT_VALUED_OPTIONS) : undefined;
  const lead = words.slice(0, words.length - program.args.length - 1);

  if (clean?.name === CLEAN && lead.some(({ text }) => GIT_ASSIGNMENT.test(text))) {
    return refuse('not-literal', guardReasons.cleanVariable);
  }

  if (clean?.name === CLEAN) {
    return judgeGitClean(clean, cwd, place);
  }

  const extractTarget = readExtractTarget(program);
  const extract = extractTarget === undefined ? PASS : judgeExtract(extractTarget, cwd, place);

  return extract.kind === 'pass' ? judgeWrites(findPathWrites(program), cwd, place) : extract;
}

function findSkip(program: Command, place: Place): GuardVerdict | undefined {
  const credentials = getCredentialsSkip(program);
  const money = getMoneySkip(program, place.run);
  const others = getOthersSkip(program);

  if (credentials !== undefined) {
    return skip('credentials', credentials, place);
  }

  if (money !== undefined) {
    return skip('money', money, place);
  }

  return others === undefined ? undefined : skip('others', others, place);
}

// git clean: the files git clean -n lists with the same words; an exclude,
// a word that is not literal, a pathspec the shell or git would expand, and
// an option that changes how pathspecs read are refused.
function judgeGitClean(clean: Subcommand, cwd: string | undefined, place: Place): GuardVerdict {
  if (clean.args.some(({ text }) => CLEAN_EXCLUDE.test(text))) {
    return refuse('not-literal', guardReasons.cleanExclude);
  }

  const hidden = [...clean.lead, ...clean.args].find(({ isLiteral }) => !isLiteral)
    ?? clean.lead.find(({ text }) => PATHSPEC_OPTIONS.includes(text))
    ?? readOperands(clean.args, [])
      .find(({ text }) => EXPANSION.test(text) || text.startsWith(PATHSPEC_MAGIC));

  if (hidden !== undefined || cwd === undefined) {
    return refuse('not-literal', guardReasons.notLiteral(hidden?.text ?? CURRENT_DIRECTORY.text));
  }

  const paths = listGitCleanPaths({
    lead: clean.lead.map(({ text }) => text),
    args: clean.args.map(({ text }) => text),
  }, cwd, place);

  return paths.length === 0 ? PASS : { kind: 'backup', paths };
}

// An extraction into an existing directory outside the project root or one
// that holds files git does not track.
function judgeExtract(word: Word, cwd: string | undefined, place: Place): GuardVerdict {
  const path = resolvePathWord(word, cwd, place.home);

  if (path === undefined) {
    return refuse('not-literal', guardReasons.notLiteral(word.text));
  }

  if (!isDirectory(path)) {
    return PASS;
  }

  const isOutside = getInsidePath(path, place.projectRoot) === undefined;

  return isOutside || listBackupPaths(path, place).length > 0
    ? refuse('extract-target', guardReasons.extractTarget(path))
    : PASS;
}

function judgeRedirection(
  target: RedirectionTarget,
  cwd: string | undefined,
  place: Place,
): GuardVerdict {
  if (target.operator === READ_OPERATOR) {
    return PASS;
  }

  const kind = APPEND_OPERATORS.includes(target.operator) ? 'append' : 'overwrite';

  return judgeWrites([{ kind, word: target.word }], cwd, place);
}

function judgeWrites(
  writes: readonly PathWrite[],
  cwd: string | undefined,
  place: Place,
): GuardVerdict {
  const paths: string[] = [];

  for (const write of writes) {
    const resolved = resolveWrite(write, cwd, place.home);

    if (resolved.kind === 'hidden') {
      return refuse('not-literal', guardReasons.notLiteral(resolved.word));
    }

    for (const { path, isBackedUp } of resolved.landings) {
      if (isCredentialPath(path, place.home, toFullRealPath)) {
        return skip('credentials', guardReasons.credentials.path(path), place);
      }

      if (write.kind === 'append') {
        continue;
      }

      const isDelete = write.kind === 'replace' || write.kind === 'search';

      if (isCriticalPath(path, place) || (isDelete && holdsGit(path))) {
        return refuse('critical-path', guardReasons.criticalPath(path));
      }

      if (isBackedUp) {
        paths.push(...listBackupPaths(path, place));
      }
    }
  }

  return paths.length === 0 ? PASS : { kind: 'backup', paths };
}

// The paths a write lands on: its own path, or, for the target of a copy,
// move or link that is a directory, each source's name inside it; through a
// link at the end for a write that follows links.
function resolveWrite(write: PathWrite, cwd: string | undefined, home: string): Resolved {
  const path = resolvePathWord(write.word, cwd, home);
  const isThroughLinks = write.kind === 'overwrite' || write.kind === 'append'
    || (write.kind === 'target' && write.isThroughLinks);
  const toLanding = isThroughLinks ? toThroughPath : toEntryPath;

  if (path === undefined) {
    return { kind: 'hidden', word: write.word.text };
  }

  if (write.kind !== 'target' || !isDirectory(path)) {
    return { kind: 'paths', landings: [toLanding(path)] };
  }

  const landings: Landing[] = [];

  for (const source of write.sources) {
    const sourcePath = resolvePathWord(source, cwd, home);

    if (sourcePath === undefined) {
      return { kind: 'hidden', word: source.text };
    }

    landings.push(toLanding(join(path, basename(sourcePath))));
  }

  return { kind: 'paths', landings };
}

// `/`, the home directory, the project root, an ancestor of either, and the
// project's .git, whose removal would take the restore point with it.
function isCriticalPath(path: string, place: Place): boolean {
  return isSelfOrAncestor(path, place.home) || isSelfOrAncestor(path, place.projectRoot)
    || path === join(place.projectRoot, GIT_DIRECTORY);
}

// A directory that holds a .git, the root of a repository whose history a
// delete under it would take.
function holdsGit(path: string): boolean {
  return isDirectory(path) && isPresent(join(path, GIT_DIRECTORY));
}

function isSelfOrAncestor(path: string, of: string): boolean {
  return path === of || of.startsWith(path.endsWith(sep) ? path : `${ path }${ sep }`);
}

// The directory each command starts in, and after the last one, moved by
// each `cd` before it; undefined from a move the guard cannot follow.
function getCwds(split: Split, cwd: string): readonly (string | undefined)[] {
  const cwds: (string | undefined)[] = [cwd];

  split.commands.forEach((words, index) => {
    const cd = readCd(words);
    // A `cd` in a subshell or a pipeline moves only itself.
    const isIsolatedCd = cd.kind !== 'none' && split.isolated[index] === true;

    cwds.push(getNextCwd(cwds[index], isIsolatedCd ? UNKNOWN_CD : cd));
  });

  return cwds;
}

function getNextCwd(cwd: string | undefined, cd: Cd): string | undefined {
  switch (cd.kind) {
    case 'none':
      return cwd;
    case 'unknown':
      return undefined;
    case 'to':
      if (isAbsolute(cd.directory)) {
        return cd.directory;
      }

      return cwd === undefined ? undefined : resolve(cwd, cd.directory);
  }
}

// Where a write through links lands, every link resolved; a link whose end
// cannot be read (a dangling link, /dev/stderr into a pipe on Linux) keeps
// its own path and has no file to copy.
function toThroughPath(path: string): Landing {
  try {
    return { path: realpathSync(path), isBackedUp: true };
  } catch {
    return { path: toRealPath(path), isBackedUp: !isLink(path) };
  }
}

// Where a write that replaces a link itself lands.
function toEntryPath(path: string): Landing {
  return { path: toRealPath(path), isBackedUp: true };
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function isPresent(path: string): boolean {
  try {
    lstatSync(path);

    return true;
  } catch {
    return false;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function skip(guard: SkipRow['guard'], cause: string, place: Place): GuardVerdict {
  return { kind: 'skip', guard, reason: guardReasons.skip(cause), command: place.line };
}

function refuse(cause: RefuseRow['cause'], reason: string): GuardVerdict {
  return { kind: 'refuse', guard: 'no-backup', cause, reason };
}
