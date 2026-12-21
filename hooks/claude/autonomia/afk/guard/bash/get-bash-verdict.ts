import { lstatSync, realpathSync, statSync, type Stats } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { runGit } from '../../../../../shared/git/run-git.ts';
import { readCd, UNKNOWN_CD, type Cd } from '../../../../../shared/gh/calls/read-cd.ts';
import {
  splitCommands,
  type RedirectionTarget,
  type Split,
  type Word,
} from '../../../../../shared/gh/shell/split-commands.ts';
import { getAfkDirectory, RUN_FILES } from '../../../../../shared/afk/get-run-directory.ts';
import type { RunState } from '../../../../shared/afk/state/read-run-state.ts';
import type { RefuseRow, SkipRow } from '../../state/run-row-kinds.ts';
import {
  findPathWrites,
  readFindExecs,
  readFindStarts,
  type PathWrite,
} from './find-path-writes.ts';
import {
  getCredentialsSkip,
  isCodexPlugin,
  isCredentialPath,
  matchCredentialPlace,
} from './get-credentials-skip.ts';
import { getApiKeySkip, getMoneySkip } from './get-money-skip.ts';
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
  readShellString,
  readSubcommand,
  readXargsCommand,
  type Command,
  type Subcommand,
} from './read-command.ts';
import { readExtractTarget } from './read-extract-target.ts';
import {
  EXPANSION,
  foldCase,
  resolvePathPattern,
  resolvePathPrefix,
  resolvePathWord,
  toFullRealPath,
  toRealPath,
} from './resolve-path-word.ts';

// The guard's answer to a step: let it run; skip it, with the command the
// person may run later; copy these files first and let it run; or refuse it
// for want of a backup, with a reason that names the retry when one exists.
// A pass or a backup marked namesApiKey lets through a step that names an
// API key, which runs only as one of the run's API steps.
export type GuardVerdict =
  | { readonly kind: 'pass'; readonly namesApiKey?: true }
  | {
    readonly kind: 'skip';
    readonly guard: SkipRow['guard'];
    readonly reason: string;
    readonly command: string;
  }
  | { readonly kind: 'backup'; readonly paths: readonly string[]; readonly namesApiKey?: true }
  | {
    readonly kind: 'refuse';
    readonly guard: RefuseRow['guard'];
    readonly cause: RefuseRow['cause'];
    readonly reason: string;
  };

// Where a Bash command runs: the absolute directory it starts in, the home
// directory, the environment for git, and the run it runs in, whose
// directory holds the one finish list a command may write.
export interface GuardContext {
  readonly cwd: string;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly run: Pick<
    RunState,
    'projectRoot' | 'workRoot' | 'runDirectory' | 'billing' | 'nestedSessions'
  >;
  // The state directory, absolute, which holds the run's state, its launch
  // limit and its launch log, and the plugin's data directory, absolute,
  // which holds the marker that a run is active.
  readonly dataDir: string;
  readonly pluginDataDir: string;
  // What a command that names an API key gets: skipped as money, as when
  // absent, or let through to the rest of the guard, when the run has an API
  // step left; a nested claude session that carries a key is skipped either
  // way.
  readonly apiKeyCommands?: ApiKeyCommands;
}

export type ApiKeyCommands = 'pass' | 'skip';

interface Place {
  readonly line: string;
  readonly home: string;
  readonly dataDir: string;
  readonly pluginDataDir: string;
  readonly run: GuardContext['run'];
  readonly apiKeyCommands: ApiKeyCommands;
  // The run's roots, their links resolved: the state root, which holds the
  // run's directory, and the work root, whose files git tracks.
  readonly stateRoot: string;
  readonly workRoot: string;
  // The tops of the work trees that hold the state root and the work root,
  // each root itself unless it is a subdirectory of its work tree.
  readonly stateTop: string;
  readonly workTop: string;
  // The shared git directory of each tree top that is a linked worktree,
  // which holds the restore point under a checkout that may be no root.
  readonly sharedGitDirs: readonly string[];
  // git in the work root.
  readonly git: GitPlace;
}

// Where a command's operands come from: its own line; a find, whose -exec
// gets the files under the find's start paths, made absolute where the guard
// can tell them and left not literal where it cannot; or xargs, which adds
// operands read from a pipe. A shell string a find or xargs runs keeps the
// source for its commands and its redirections, as its `{}` and its
// arguments name the same files.
type Source =
  | { readonly kind: 'line' }
  | { readonly kind: 'find'; readonly starts: readonly Word[] }
  | { readonly kind: 'pipe' };

// The directory a command runs in, undefined when the guard cannot tell,
// where its operands come from, and whether the line gave its environment an
// API key: an export or an assignment alone before it, or a key the command
// that runs it names.
interface Scope {
  readonly cwd: string | undefined;
  readonly source: Source;
  readonly hasApiKey: boolean;
}

// The paths a write lands on, a word the guard cannot read, or a link that
// leads to no file, through which the write would create one unseen.
type Resolved =
  | { readonly kind: 'paths'; readonly paths: readonly string[] }
  | { readonly kind: 'hidden'; readonly word: string }
  | { readonly kind: 'dangling'; readonly path: string };

const PASS: GuardVerdict = { kind: 'pass' };
const LINE: Source = { kind: 'line' };
const PIPE: Source = { kind: 'pipe' };
// The programs that run or read a plugin Codex installed, where a run's own
// record and finish programs lie. Any other program that names one may write
// it, as `curl -o` does, and is skipped as one that names credentials.
const PLUGIN_READERS: readonly string[] = [
  'bash', 'sh', 'node', 'cat', 'head', 'tail', 'sed', 'nl', 'wc', 'grep', 'rg', 'ls',
];
const EVAL = 'eval';
const EXPORT = 'export';
// A program word that is a command substitution: the split leaves `$` alone
// before the parenthesis of `$(which git)`, keeps `"$(which git)"` whole, and
// a backtick in `` `which git` ``.
const SUBSTITUTION = /\$$|^\$\(|`/u;
// The placeholder for the files a find gives its -exec.
const FOUND_FILES = '{}';
// What the found files read as in the text of a word beside other text: a
// glob, so that the word's literal start ends at them as at an expansion.
const FOUND_AS_GLOB = '*';
// The writer a pipedPaths refusal names for a redirection.
const SHELL_REDIRECTION = 'a redirection';
// The operands xargs adds to its command, read from a pipe.
const PIPED_OPERANDS: Word = { text: FOUND_FILES, isLiteral: false };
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
// The options of git before clean that the dry run would run under too: a
// config, a config from the environment, another git.
const GIT_RUN_OPTION = /^(?:-c$|--config-env(?:=|$)|--exec-path(?:=|$))/u;
const READ_OPERATOR = '<';
const APPEND_OPERATORS: readonly string[] = ['>>', '&>>'];
// The option of git that moves it to another directory, and the subcommands
// that rewrite a checkout's tracked files, its index or its stash, but the
// actions of git stash that only read.
const CHANGE_DIRECTORY = '-C';
const TREE_CHANGES: readonly string[] = [
  'checkout', 'restore', 'reset', 'stash', 'switch', 'rm', 'mv', 'checkout-index', 'read-tree',
];
const STASH = 'stash';
const STASH_READS: readonly string[] = ['list', 'show'];
const TOP_LEVEL: readonly string[] = ['rev-parse', '--show-toplevel'];
const COMMON_DIR: readonly string[] = ['rev-parse', '--path-format=absolute', '--git-common-dir'];
// The actions of git worktree that take a work tree's folder away, and the
// listing that names each work tree on a line of its own.
const WORKTREE = 'worktree';
const WORKTREE_REMOVALS: readonly string[] = ['remove', 'move'];
const WORKTREE_LIST: readonly string[] = ['worktree', 'list', '--porcelain'];
const WORKTREE_LINE = 'worktree ';
const TRAILING_SLASHES = /\/+$/u;

// The guard's verdict on a Bash command of a run, read from its literal
// words: a step that sends a change off the machine, spends money or touches
// credentials is skipped; a written path that is no literal word, but one
// touch or mkdir makes, a write to a critical path other than an append, a
// touch or a mkdir, any write to a file of the run, and an extraction over
// files no restore point holds are refused; a file outside the run's work
// root or one git does not track is copied before a command removes or
// replaces it; a git command that rewrites the state root's checkout, when
// that is not the work root's, is refused, as the restore point holds the
// work root's alone. The first skip or refusal answers for the whole line,
// command by command in the order written, each command's redirections
// before it. The guard reads through the wrappers a model writes in ordinary
// work: a prefix such as `timeout 60`, `bash -c` with a literal string, the
// -exec of a find and the command of xargs; it refuses eval and a program
// word that is a command substitution. A git run that fails throws.
export function getBashVerdict(command: string, context: GuardContext): GuardVerdict {
  const workRoot = toFullRealPath(context.run.workRoot);
  const stateRoot = toFullRealPath(context.run.projectRoot);
  const stateTop = findTreeTop(stateRoot);
  const workTop = findTreeTop(workRoot);
  const place: Place = {
    line: command,
    home: toFullRealPath(context.home),
    stateRoot,
    workRoot,
    stateTop,
    workTop,
    sharedGitDirs: [...new Set([stateTop, workTop])]
      .flatMap((top) => findSharedGitDir(top, context.env)),
    git: { projectRoot: workRoot, env: context.env },
    dataDir: context.dataDir,
    pluginDataDir: context.pluginDataDir,
    run: context.run,
    apiKeyCommands: context.apiKeyCommands ?? 'skip',
  };
  const scope: Scope = { cwd: toFullRealPath(context.cwd), source: LINE, hasApiKey: false };

  return judgeLine(command, scope, place);
}

// Every command of a line and its redirections, from the scope's directory,
// each command's operands coming from the scope's source.
function judgeLine(line: string, scope: Scope, place: Place): GuardVerdict {
  const split = splitCommands(line);

  if ('failure' in split) {
    return refuse('not-literal', guardReasons.unreadable(split.failure));
  }

  const cwds = getCwds(split, scope.cwd);
  const keyed = getKeyedCommands(split, scope.hasApiKey);

  return combine(cwds.flatMap((at, index) => {
    const hasApiKey = keyed[index] ?? scope.hasApiKey;
    const each: Scope = { cwd: at, source: scope.source, hasApiKey };

    return [
      ...split.redirections.filter(({ command }) => command === index)
        .map((target) => () => judgeRedirection(target, each, place)),
      ...split.commands.slice(index, index + 1)
        .map((words) => () => judgeCommand(words, each, place)),
    ];
  }));
}

// Whether each command of a line runs with an API key the line gave the
// shell: one the scope carries, or one an export or an assignment alone set
// before it; an assignment alone counts, as `set -a` exports it.
function getKeyedCommands(split: Split, hasApiKey: boolean): readonly boolean[] {
  return Array.from(split.commands.keys(), (index) => hasApiKey
    || split.commands.slice(0, index).some(setsApiKey));
}

function setsApiKey(words: readonly Word[]): boolean {
  const program = readCommand(words);

  return (program === undefined || program.name === EXPORT) && getApiKeySkip(words) !== undefined;
}

// The first skip or refusal of the judgments in order, or the backups of
// them all, marked when any of them names an API key.
function combine(judgments: readonly (() => GuardVerdict)[]): GuardVerdict {
  const paths: string[] = [];
  let isApiKeyNamed = false;

  for (const judge of judgments) {
    const verdict = judge();

    if (verdict.kind === 'skip' || verdict.kind === 'refuse') {
      return verdict;
    }

    isApiKeyNamed ||= verdict.namesApiKey === true;

    if (verdict.kind === 'backup') {
      paths.push(...verdict.paths);
    }
  }

  const combined: GuardVerdict = paths.length === 0
    ? PASS
    : { kind: 'backup', paths: [...new Set(paths)] };

  return isApiKeyNamed ? markApiKey(combined) : combined;
}

// A command that names an API key is skipped as money, unless the run lets
// it pass, when the rest of the guard judges it and its verdict is marked, so
// that a later step of the line (`KEY=x node a.js && git push`) still answers
// for the line.
function judgeCommand(words: readonly Word[], scope: Scope, place: Place): GuardVerdict {
  const program = readCommand(words);
  const apiKey = getApiKeySkip(words);

  if (program === undefined) {
    if (apiKey === undefined) {
      return PASS;
    }

    return place.apiKeyCommands === 'pass' ? markApiKey(PASS) : skip('money', apiKey, place);
  }

  const lead = words.slice(0, words.length - program.args.length - 1);
  const programWord = words[lead.length];

  if (program.name === EVAL) {
    return refuse('not-literal', guardReasons.runItself(EVAL));
  }

  if (programWord !== undefined && !programWord.isLiteral && SUBSTITUTION.test(programWord.text)) {
    return refuse('not-literal', guardReasons.runItself('a command substitution'));
  }

  const named = PLUGIN_READERS.includes(program.name)
    ? words.filter((word) => !isPluginWord(word, scope.cwd, place)) : words;
  const credentials = findCredentialPath(named, scope.cwd, place);

  if (credentials !== undefined) {
    return skip('credentials', guardReasons.credentials.path(credentials), place);
  }

  const hasApiKey = scope.hasApiKey || apiKey !== undefined;
  const skipped = findSkip({ words, program, hasApiKey }, place);

  if (skipped !== undefined) {
    return skipped;
  }

  const verdict = judgeWrapped({ program, lead }, { ...scope, hasApiKey }, place);

  return apiKey === undefined ? verdict : markApiKey(verdict);
}

// A pass or a backup marked as naming an API key; a skip or a refusal as it is.
function markApiKey(verdict: GuardVerdict): GuardVerdict {
  return verdict.kind === 'pass' || verdict.kind === 'backup'
    ? { ...verdict, namesApiKey: true }
    : verdict;
}

// A command no skip names: the command a wrapper runs, a git clean, a git
// command that rewrites a checkout or takes a work tree away, an extraction,
// and the paths it writes; `lead` holds the words before the program.
function judgeWrapped(
  { program, lead }: { readonly program: Command; readonly lead: readonly Word[] },
  scope: Scope,
  place: Place,
): GuardVerdict {
  const shellString = readShellString(program);
  const xargsWords = readXargsCommand(program);

  if (shellString !== undefined && 'unknown' in shellString) {
    return refuse('not-literal', guardReasons.notLiteral(shellString.unknown.text));
  }

  if (xargsWords !== undefined && 'unknown' in xargsWords) {
    return refuse('not-literal', guardReasons.notLiteral(xargsWords.unknown.text));
  }

  const clean = program.name === GIT ? readSubcommand(program, GIT_VALUED_OPTIONS) : undefined;

  if (shellString !== undefined) {
    return shellString.isLiteral
      ? judgeLine(shellString.text, scope, place)
      : refuse('not-literal', guardReasons.runItself(`this ${ program.name } -c string`));
  }

  if (xargsWords !== undefined) {
    return judgeCommand([...xargsWords, PIPED_OPERANDS], { ...scope, source: PIPE }, place);
  }

  if (clean?.name === CLEAN) {
    return judgeGitCleanLead(clean, lead) ?? judgeGitClean(clean, scope.cwd, place);
  }

  const gitChange = clean === undefined
    ? undefined
    : judgeTreeChange(clean, scope.cwd, place) ?? judgeWorktreeRemoval(clean, scope.cwd, place);

  if (gitChange !== undefined) {
    return gitChange;
  }

  const execs = readFindExecs(program);

  if (execs.length > 0) {
    return judgeFindExecs(program, scope, place);
  }

  return judgeOwnWrites(program, scope, place);
}

// The extraction and the path writes of a command, placed by where its
// operands come from: a write to the files a find gives lands under the
// find's start paths, and a delete or an overwrite from xargs is refused, as
// the guard cannot read the pipe that names its paths; an append to them or
// a touch or mkdir of them is left unread.
function judgeOwnWrites(program: Command, scope: Scope, place: Place): GuardVerdict {
  const extractTarget = readExtractTarget(program);
  const writes = findPathWrites(program);
  const isChange = extractTarget !== undefined || writes.some(({ kind }) => !isAddition(kind));

  if (scope.source.kind === 'pipe' && isChange) {
    return refuse('not-literal', guardReasons.pipedPaths(program.name));
  }

  const extract = extractTarget === undefined
    ? PASS
    : judgeExtract(extractTarget, scope.cwd, place);
  const placed = scope.source.kind === 'find'
    ? writes.flatMap((write) => placeFoundWrite(write, scope.source))
    : writes.filter(({ word }) => word !== PIPED_OPERANDS);

  return extract.kind === 'pass' ? judgeWrites(placed, scope, place) : extract;
}

// A find's own -delete and the commands of its -exec, each over the files
// under the find's start paths; -execdir runs in each file's directory, so a
// relative path of its own cannot be told. A start path the guard cannot
// tell refuses only a write to the files found under it.
function judgeFindExecs(program: Command, scope: Scope, place: Place): GuardVerdict {
  const starts = readFindStarts(program.args).map((start): Word => {
    const path = resolvePathWord(start, scope.cwd, place.home);

    return path === undefined
      ? { text: start.text, isLiteral: false }
      : { text: path, isLiteral: true };
  });

  return combine([
    () => judgeOwnWrites(program, scope, place),
    ...readFindExecs(program).map(({ words, isInFileDirectory }) => () => judgeCommand(words, {
      cwd: isInFileDirectory ? undefined : scope.cwd,
      source: { kind: 'find', starts },
      hasApiKey: scope.hasApiKey,
    }, place)),
  ]);
}

// A write of a command a find runs: one to the found files (a word that is
// exactly `{}`) removes or replaces under the start paths, one into a
// directory with found files as sources may replace any file under it, and
// any other write stays. A word that holds `{}` beside other text (`{}.bak`)
// is made not literal, so it is refused with the retry for a word the guard
// cannot tell.
function placeFoundWrite(write: PathWrite, source: Source): readonly PathWrite[] {
  const starts = source.kind === 'find' ? source.starts : [];

  if (write.word.text === FOUND_FILES) {
    return starts.map((word) => ({ kind: isAddition(write.kind) ? write.kind : 'search', word }));
  }

  if (isBesideFound(write.word)) {
    return [{ ...write, word: unread(write.word) }];
  }

  if (write.kind !== 'target') {
    return [write];
  }

  if (write.sources.some(isBesideFound)) {
    const sources = write.sources.map((word) => (isBesideFound(word) ? unread(word) : word));

    return [{ ...write, sources }];
  }

  return write.sources.some(({ text }) => text === FOUND_FILES)
    ? [{ kind: 'search', word: write.word }]
    : [write];
}

// A write that removes and replaces nothing: an append, a touch or a mkdir.
function isAddition(kind: PathWrite['kind']): kind is 'append' | 'create' {
  return kind === 'append' || kind === 'create';
}

function isBesideFound({ text }: Word): boolean {
  return text.includes(FOUND_FILES) && text !== FOUND_FILES;
}

function unread({ text }: Word): Word {
  return { text, isLiteral: false };
}

// Whether a word tells its whole path among the plugins Codex installed.
function isPluginWord(word: Word, cwd: string | undefined, place: Place): boolean {
  const path = resolvePathWord(word, cwd, place.home);

  return path !== undefined && isCodexPlugin(path, place.home, toFullRealPath);
}

// The first word of a command that names a credentials path, a read of it
// included.
function findCredentialPath(
  words: readonly Word[],
  cwd: string | undefined,
  place: Place,
): string | undefined {
  return words.map((word) => findWordCredentials(word, cwd, place))
    .find((path) => path !== undefined);
}

// The credentials path a word names: its path; for a word the guard cannot
// resolve, the text before its first expansion when that lies in a
// credentials directory or names a credentials file (`~/.ssh/id_*`), and not
// when it is only the home directory (`~/notes/*.md`); and for a word whose
// only expansions are globs, the credentials place its pattern can match
// (`~/.s*/id_rsa`, `~/.*rc`), tested against those places alone.
function findWordCredentials(
  word: Word,
  cwd: string | undefined,
  place: Place,
): string | undefined {
  const path = resolvePathWord(word, cwd, place.home) ?? resolvePathPrefix(word, cwd, place.home);

  if (path !== undefined && isCredentialPath(path, place.home, toFullRealPath)) {
    return path;
  }

  const pattern = resolvePathPattern(word, cwd, place.home);

  return pattern === undefined
    ? undefined
    : matchCredentialPlace(pattern, place.home, toFullRealPath);
}

// The login and --no-nested skips of a nested session answer before an API
// key's, as they skip the session whatever key it carries.
function findSkip(
  command: {
    readonly words: readonly Word[];
    readonly program: Command;
    readonly hasApiKey: boolean;
  },
  place: Place,
): GuardVerdict | undefined {
  const { program } = command;
  const credentials = getCredentialsSkip(program);
  const money = getMoneySkip(program, place.run) ?? findApiKeySkip(command, place);
  const others = getOthersSkip(program);

  if (credentials !== undefined) {
    return skip('credentials', credentials, place);
  }

  if (money !== undefined) {
    return skip('money', money, place);
  }

  return others === undefined ? undefined : skip('others', others, place);
}

// Why a command that names or carries an API key is skipped as money: any
// such command, unless the run lets API key commands pass; then only a
// nested claude session that carries one, as a session billed through a key
// is never an API step.
function findApiKeySkip(
  { words, program, hasApiKey }: Parameters<typeof findSkip>[0],
  place: Place,
): string | undefined {
  if (place.apiKeyCommands === 'skip') {
    return getApiKeySkip(words);
  }

  return hasApiKey && startsNestedSession(program, place) ? guardReasons.money.apiKey : undefined;
}

// Whether a command starts a nested claude session: the money skip of a run
// with nested sessions off names each one and nothing else.
function startsNestedSession(program: Command, place: Place): boolean {
  return getMoneySkip(program, { ...place.run, nestedSessions: false }) !== undefined;
}

// A git clean the dry run would not match: behind a GIT_ variable, or with an
// option of git that the dry run would run under too.
function judgeGitCleanLead(clean: Subcommand, lead: readonly Word[]): GuardVerdict | undefined {
  if (lead.some(({ text }) => GIT_ASSIGNMENT.test(text))) {
    return refuse('not-literal', guardReasons.cleanVariable);
  }

  return clean.lead.some(({ text }) => GIT_RUN_OPTION.test(text))
    ? refuse('not-literal', guardReasons.cleanOption)
    : undefined;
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
  }, cwd, place.git);

  const runFile = paths.find((path) => isRunFile(path, place, true));

  if (runFile !== undefined) {
    return refuse('critical-path', guardReasons.runFile(runFile));
  }

  return paths.length === 0 ? PASS : { kind: 'backup', paths };
}

// A git command that rewrites a checkout, in a run whose roots differ: refused
// in the state root's checkout, which the restore point does not hold, and
// where the guard cannot tell the directory git runs in; undefined for any
// other git command, in any other checkout, and in a run of one root.
function judgeTreeChange(
  subcommand: Subcommand,
  cwd: string | undefined,
  place: Place,
): GuardVerdict | undefined {
  if (!isTreeChange(subcommand) || foldCase(place.stateRoot) === foldCase(place.workRoot)) {
    return undefined;
  }

  const directory = readGitDirectory(subcommand.lead, cwd, place.home);

  if (typeof directory !== 'string') {
    return refuse('not-literal', guardReasons.notLiteral(directory.text));
  }

  const { name } = subcommand;

  return isStateCheckout(directory, place)
    ? refuse('critical-path', guardReasons.outsideCheckout(name, directory, place.workRoot))
    : undefined;
}

// git reads a stash action only in the first word after `stash`.
function isTreeChange(subcommand: Subcommand): boolean {
  const [action] = subcommand.args;

  return TREE_CHANGES.includes(subcommand.name)
    && !(subcommand.name === STASH && STASH_READS.includes(action?.text ?? ''));
}

// A git worktree remove or move of a critical path, the work root or a work
// tree that holds it among them, refused as a delete of it is: the path the
// target names, or a work tree whose path ends in the target's components,
// which git also reads as its name; one whose path the guard cannot tell is
// refused; undefined for any other.
function judgeWorktreeRemoval(
  subcommand: Subcommand,
  cwd: string | undefined,
  place: Place,
): GuardVerdict | undefined {
  const [action, target] = readOperands(subcommand.args, []);

  if (subcommand.name !== WORKTREE || action === undefined || target === undefined
    || !WORKTREE_REMOVALS.includes(action.text)) {
    return undefined;
  }

  const directory = readGitDirectory(subcommand.lead, cwd, place.home);
  const at = typeof directory === 'string' ? directory : undefined;
  const path = resolvePathWord(target, at, place.home);

  if (path === undefined) {
    return refuse('not-literal', guardReasons.notLiteral(target.text));
  }

  const critical = [path, ...listWorktreesBySuffix(target.text, at, place)]
    .map((each) => toFullRealPath(each))
    .find((each) => isCriticalPath(each, place));

  return critical === undefined
    ? undefined
    : refuse('critical-path', guardReasons.criticalPath(critical));
}

// The work trees of the repository git runs in whose path ends in the
// components of a name; none where git lists none.
function listWorktreesBySuffix(
  name: string,
  directory: string | undefined,
  place: Place,
): readonly string[] {
  const suffix = foldCase(name.replace(TRAILING_SLASHES, ''));
  const run = directory !== undefined && isDirectory(directory)
    ? runGit(WORKTREE_LIST, directory, place.git.env)
    : undefined;

  return run?.status === 0 && suffix !== '' ? run.stdout.split('\n')
    .filter((line) => line.startsWith(WORKTREE_LINE))
    .map((line) => line.slice(WORKTREE_LINE.length))
    .filter((path) => foldCase(path).endsWith(`/${ suffix }`)) : [];
}

// The directory git runs in: cwd moved by each -C of git's options; the word
// the guard cannot resolve where it cannot tell it, `.` for an unknown cwd.
function readGitDirectory(
  lead: readonly Word[],
  cwd: string | undefined,
  home: string,
): string | Word {
  let directory = cwd;
  let hidden = CURRENT_DIRECTORY;

  lead.forEach((word, index) => {
    const value = lead[index + 1];

    if (word.text === CHANGE_DIRECTORY && value !== undefined) {
      directory = resolvePathWord(value, directory, home);
      hidden = value;
    }
  });

  return directory ?? hidden;
}

// Whether a directory lies in the state root's checkout and not in the work
// root's, by the top-level git gives each; false where git finds none.
function isStateCheckout(directory: string, place: Place): boolean {
  const top = readTopLevel(directory, place);

  return top !== undefined && top === readTopLevel(place.stateRoot, place)
    && top !== readTopLevel(place.workRoot, place);
}

// The top-level of the work tree that holds a directory, its links resolved
// and its case folded; undefined for no directory or no work tree.
function readTopLevel(directory: string, place: Place): string | undefined {
  if (!isDirectory(directory)) {
    return undefined;
  }

  const run = runGit(TOP_LEVEL, directory, place.git.env);

  return run.status === 0 ? foldCase(toFullRealPath(run.stdout.trim())) : undefined;
}

// An extraction into an existing directory outside the work root or one that
// holds files git does not track.
function judgeExtract(word: Word, cwd: string | undefined, place: Place): GuardVerdict {
  const path = resolvePathWord(word, cwd, place.home);

  if (path === undefined) {
    return refuse('not-literal', guardReasons.notLiteral(word.text));
  }

  if (!isDirectory(path)) {
    return PASS;
  }

  const isOutside = getInsidePath(path, place.workRoot) === undefined;

  return isOutside || listBackupPaths(path, place.git).length > 0
    ? refuse('extract-target', guardReasons.extractTarget(path))
    : PASS;
}

// A redirection: a read of a credentials path is skipped as one; a
// write is placed by where its scope's operands come from: in a shell
// string a find runs, a target with `{}` lands under the find's start paths;
// in one xargs runs, an overwrite is refused whatever its target, as the pipe
// may name it (`-I %`), a device file such as /dev/null aside.
function judgeRedirection(target: RedirectionTarget, scope: Scope, place: Place): GuardVerdict {
  if (target.operator === READ_OPERATOR) {
    const credentials = findCredentialPath([target.word], scope.cwd, place);

    return credentials === undefined
      ? PASS
      : skip('credentials', guardReasons.credentials.path(credentials), place);
  }

  const kind = APPEND_OPERATORS.includes(target.operator) ? 'append' : 'overwrite';
  const write: PathWrite = { kind, word: target.word };
  const targetPath = resolvePathWord(target.word, scope.cwd, place.home);

  if (scope.source.kind === 'pipe' && kind === 'overwrite' && !isDevice(targetPath)) {
    return refuse('not-literal', guardReasons.pipedPaths(SHELL_REDIRECTION));
  }

  const placed = scope.source.kind === 'find' ? placeFoundWrite(write, scope.source) : [write];

  return judgeWrites(placed, scope, place);
}

function judgeWrites(writes: readonly PathWrite[], scope: Scope, place: Place): GuardVerdict {
  const paths: string[] = [];

  for (const write of writes) {
    const resolved = resolveWrite(write, scope.cwd, place.home);

    // A touch or a mkdir of a path the guard cannot tell passes, as a read of
    // one does: it removes nothing, and ordinary work makes such paths; one
    // whose literal start already lies among the run's files is refused.
    if (resolved.kind === 'hidden' && write.kind === 'create') {
      const runPrefix = findRunPrefix(write.word, scope, place);

      if (runPrefix !== undefined) {
        return refuse('critical-path', guardReasons.runFile(runPrefix));
      }

      continue;
    }

    if (resolved.kind === 'hidden') {
      return refuse('not-literal', guardReasons.notLiteral(resolved.word));
    }

    if (resolved.kind === 'dangling') {
      return isCredentialPath(resolved.path, place.home, toFullRealPath)
        ? skip('credentials', guardReasons.credentials.path(resolved.path), place)
        : refuse('not-literal', guardReasons.danglingLink(resolved.path));
    }

    for (const path of resolved.paths) {
      const isDelete = write.kind === 'replace' || write.kind === 'search';

      if (isCredentialPath(path, place.home, toFullRealPath)) {
        return skip('credentials', guardReasons.credentials.path(path), place);
      }

      const isCritical = isCriticalPath(path, place) || (isDelete && holdsGit(path));

      if (!isAddition(write.kind) && isCritical) {
        return refuse('critical-path', guardReasons.criticalPath(path));
      }

      if (isRunFile(path, place, isDelete)) {
        return refuse('critical-path', guardReasons.runFile(path));
      }

      if (isAddition(write.kind)) {
        continue;
      }

      paths.push(...listBackupPaths(path, place.git));
    }
  }

  return paths.length === 0 ? PASS : { kind: 'backup', paths };
}

// The paths a write lands on: its own path, or, for the target of a copy,
// move or link that is a directory, each source's name inside it; through a
// link at the end for a write that follows links.
function resolveWrite(write: PathWrite, cwd: string | undefined, home: string): Resolved {
  const path = resolvePathWord(write.word, cwd, home);
  const isThroughLinks = write.kind === 'overwrite' || isAddition(write.kind)
    || (write.kind === 'target' && write.isThroughLinks);
  const toLanding = isThroughLinks ? landThrough : landOnEntry;

  if (path === undefined) {
    return { kind: 'hidden', word: write.word.text };
  }

  if (write.kind !== 'target' || !isDirectory(path)) {
    return toLanding(path);
  }

  const paths: string[] = [];

  for (const source of write.sources) {
    const sourcePath = resolvePathWord(source, cwd, home);
    const landing = sourcePath === undefined
      ? undefined
      : toLanding(join(path, basename(sourcePath)));

    if (landing === undefined) {
      return { kind: 'hidden', word: source.text };
    }

    if (landing.kind !== 'paths') {
      return landing;
    }

    paths.push(...landing.paths);
  }

  return { kind: 'paths', paths };
}

// `/`, the home directory, the state root, the work root, the shared git
// directory of a linked worktree's root, an ancestor of any, and the .git of
// each root's tree top, whose removal would take the restore point with it;
// in any case where the file system ignores case.
function isCriticalPath(path: string, place: Place): boolean {
  const folded = foldCase(path);

  return [place.home, place.stateRoot, place.workRoot, ...place.sharedGitDirs]
    .some((kept) => isSelfOrAncestor(folded, foldCase(kept)))
    || [place.stateTop, place.workTop]
      .some((top) => folded === foldCase(join(top, GIT_DIRECTORY)));
}

// The shared git directory of a tree top whose .git is a file, a linked
// worktree's, its links resolved; none where git cannot tell it, and none
// for a .git directory, which is its own and already critical, so that git
// runs before a Bash call only for a linked worktree.
function findSharedGitDir(top: string, env: NodeJS.ProcessEnv): readonly string[] {
  const dotGit = join(top, GIT_DIRECTORY);

  if (!isPresent(dotGit) || isDirectory(dotGit)) {
    return [];
  }

  const run = runGit(COMMON_DIR, top, env);

  return run.status === 0 ? [toFullRealPath(run.stdout.trim())] : [];
}

// The nearest directory at or above a directory that holds a .git, the top
// of its work tree; the directory itself where none does.
function findTreeTop(directory: string): string {
  for (let at = directory; ; at = dirname(at)) {
    if (isPresent(join(at, GIT_DIRECTORY))) {
      return at;
    }

    if (dirname(at) === at) {
      return directory;
    }
  }
}

// A path a run keeps from the model: one in the directory of runs of the
// state root or of the work root, which the run's own programs write, the
// active run's finish list in its run directory aside, which the main agent
// writes, or one in the state directory or the plugin's data directory, which
// the plugins' programs and hooks write and where an edit would end the run
// or move its deadline; for a delete, also a directory that holds any of
// them. Each directory counts as written and with its links resolved, as the
// path was.
function isRunFile(path: string, place: Place, isDelete: boolean): boolean {
  const folded = foldCase(path);
  const isUnder = (directory: string): boolean => isSelfOrInside(folded, directory)
    || (isDelete && isSelfOrAncestor(folded, directory));
  const runDirectories = [place.stateRoot, place.workRoot]
    .flatMap((root) => withLinks(getAfkDirectory(root)));
  const isFinish = withLinks(place.run.runDirectory)
    .some((directory) => folded === join(directory, RUN_FILES.finish));
  const isRunsFile = !isFinish && runDirectories.some(isUnder);

  return isRunsFile
    || [place.dataDir, place.pluginDataDir].flatMap((each) => withLinks(each)).some(isUnder);
}

// The literal start of a word that lies in a directory of run files: its text
// before its first expansion, or, in a command a find runs, before the found
// files too, whichever start lies there, the one as written first.
function findRunPrefix(word: Word, scope: Scope, place: Place): string | undefined {
  const starts = scope.source.kind === 'find' && isBesideFound(word)
    ? [word, { ...word, text: word.text.replace(FOUND_FILES, FOUND_AS_GLOB) }]
    : [word];

  return starts.map((start) => findRunStart(start, scope.cwd, place))
    .find((path) => path !== undefined);
}

// The text of a word before its first expansion, its links resolved, when it
// lies in a directory of run files as isRunFile reads one, the directory
// itself included, so that the word names a path there whatever the
// expansion gives; undefined where it does not, where no text stands before
// the expansion, where the guard cannot resolve it, and where it may still
// name the active run's finish list: its run directory itself, or a name in
// it that starts `finish.json`. A text such as `<dir>$x` that the expansion could carry to a
// sibling of the directory is read as inside it.
function findRunStart(word: Word, cwd: string | undefined, place: Place): string | undefined {
  const prefix = resolvePathPrefix(word, cwd, place.home);
  const path = prefix === undefined ? undefined : toFullRealPath(prefix);

  return path !== undefined && isRunFile(path, place, false) && !mayNameFinish(path, place)
    ? path
    : undefined;
}

function mayNameFinish(path: string, place: Place): boolean {
  const folded = foldCase(path);

  return withLinks(place.run.runDirectory).some((directory) => folded === directory
    || (dirname(folded) === directory && RUN_FILES.finish.startsWith(basename(folded))));
}

// A directory as written and with its links resolved, each folded for
// comparison.
function withLinks(directory: string): readonly string[] {
  return [directory, toFullRealPath(directory)].map((each) => foldCase(each));
}

function isSelfOrInside(path: string, directory: string): boolean {
  return path === directory || path.startsWith(`${ directory }${ sep }`);
}

// Whether a path is a device file, such as /dev/null.
function isDevice(path: string | undefined): boolean {
  try {
    return path !== undefined && statSync(path).isCharacterDevice();
  } catch {
    return false;
  }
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
function getCwds(split: Split, cwd: string | undefined): readonly (string | undefined)[] {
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

// Where a write through links lands, every link resolved: a new path where
// nothing is, no path for a link to a file of no name (/dev/stderr into a
// pipe on Linux), and a dangling link where the link leads to nothing.
function landThrough(path: string): Resolved {
  try {
    return { kind: 'paths', paths: [realpathSync.native(path)] };
  } catch {
    if (!isLink(path)) {
      return { kind: 'paths', paths: [toRealPath(path)] };
    }

    return landOnUnreadLink(path);
  }
}

// A link whose real path cannot be read: none for one whose end is a pipe,
// a device or a socket, as /dev/stderr into a pipe on Linux, which holds no
// file to copy; a dangling link where it leads to nothing; and otherwise a
// path the guard cannot tell.
function landOnUnreadLink(path: string): Resolved {
  const end = readStats(path);

  if (end === undefined) {
    return { kind: 'dangling', path: toRealPath(path) };
  }

  const isNoFile = end.isFIFO() || end.isCharacterDevice() || end.isSocket();

  return isNoFile ? { kind: 'paths', paths: [] } : { kind: 'hidden', word: toRealPath(path) };
}

// Where a write that replaces a link itself lands.
function landOnEntry(path: string): Resolved {
  return { kind: 'paths', paths: [toRealPath(path)] };
}

// What a path, its links followed, leads to, or undefined for nothing.
function readStats(path: string): Stats | undefined {
  try {
    return statSync(path);
  } catch {
    return undefined;
  }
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
