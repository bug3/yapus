import {
  accessSync, constants, existsSync, readFileSync, realpathSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { getExclusion } from '../../shared/exclusion/get-exclusion.ts';
import { getFirstLine } from '../../shared/get-first-line.ts';
import { type GitRun, runGit } from '../../shared/git/run-git.ts';
import { getHooksPath } from '../../shared/hooks-path/get-hooks-path.ts';
import { getStampPath } from '../../shared/hooks-path/get-stamp-path.ts';
import { readGlobalHooksPath } from '../../shared/hooks-path/read-global-hooks-path.ts';
import { getProjectDirectory } from '../../shared/hooks-path/get-project-directory.ts';
import { projectIdentity } from '../../shared/history/project-identity.ts';
import { isRecord } from '../../shared/is-record.ts';
import type { Hook } from '../session/read-hook.ts';
import type { Fields } from '../../shared/files/read-record.ts';
import { context, deny } from '../session/run-hook.ts';
import { hashText } from '../../shared/files/hash-text.ts';
import { advance, delivery, supply } from './delivery.ts';
import { dashViolation } from './paths/dash-violation.ts';
import { patchFiles } from '../session/patch-files.ts';
import { namedFiles } from './paths/named-files.ts';
import { promptPaths } from './paths/prompt-paths.ts';
import { readArrayCheck, type Silence } from './paths/read-array-check.ts';
import { shellPaths } from './paths/shell-paths.ts';
import { isYapusSource, type Rule, selectRules } from './select-rules.ts';

interface Target {
  readonly project: string;
  readonly path: string;
}

interface Located {
  readonly targets: Target[];
  readonly silence: Silence | undefined;
}

const DECLINED = 'No rule is broken. Ordo added the rules for these files to the context: '
  + 'check the patch against them, then send it again.';
const UNKNOWN = 'Ordo could not establish the file list. Give explicit paths and review the diff.';
// The most paths a prompt, a shell command or Git status gives rule selection.
const MAX_PATHS = 100;

export function applyRules(hook: Hook): Fields | undefined {
  const { event, input, initial, home, env } = hook;

  if (event === 'SessionEnd' || getExclusion(initial, home, env).kind === 'excluded') {
    return undefined;
  }

  const directory = delivery(hook);

  if (event === 'PreModelRequest') {
    advance(directory);

    return undefined;
  }

  if (event === 'PostCompact') {
    return undefined;
  }

  const tool = input.tool_name;
  const isPatch = event === 'PreToolUse' && tool === 'apply_patch';
  const command = isRecord(input.tool_input) ? input.tool_input.command : undefined;

  if (event === 'PostToolUse' && tool === 'apply_patch' && typeof command === 'string') {
    const { note, silence } = readArrayCheck(hook, command, directory);
    const reply = [note ?? '', silenceNotice(directory, input.turn_id, silence)]
      .filter((part) => part !== '').join('\n');

    return reply === '' ? undefined : context(event, reply);
  }

  const patch = isPatch && typeof command === 'string' ? patchFiles(command) : [];
  // Codex writes its research files to the main checkout's plans, also from
  // a linked worktree or a subfolder.
  const violation = patch.length > 0
    ? dashViolation(patch, projectIdentity(initial, env).primary, String(input.cwd))
    : undefined;

  if (violation !== undefined) {
    return deny(violation);
  }

  const paths = patch.length > 0 ? patch.flatMap(({ before, after }) => [before, after])
    : getPaths(hook, command);

  if (paths === undefined) {
    return undefined;
  }

  if (paths instanceof Error) {
    return context(event, paths.message);
  }

  const root = runGit(['rev-parse', '--show-toplevel'], initial, env);
  const project = root.status === 0 ? root.stdout.trimEnd() : initial;
  const isStart = event === 'SessionStart' || event === 'SubagentStart';

  if (paths.length === 0 && !isStart) {
    return event === 'PreToolUse' && isFirstNote(directory, input.turn_id, 'unknown')
      ? context(event, UNKNOWN) : undefined;
  }

  const isCut = patch.length === 0 && paths.length > MAX_PATHS;
  const listed = isCut ? paths.slice(0, MAX_PATHS) : paths;
  const shell = shellDirectory(hook);
  const { targets, silence } = locate(hook, project, listed.map((path) => resolve(shell, path)));

  if (targets.length === 0 && !isStart) {
    return undefined;
  }

  const rules = selectTargetRules(hook.root, project, targets);
  const request = { paths: targets.map(({ path }) => path), patch: isPatch };
  const { text, block: shouldBlock } = supply(directory, rules, request);

  if (shouldBlock) {
    return declineWith(text);
  }

  if (isStart) {
    return context(event, `${ statusLine(hook, project) }\n${ text }`);
  }

  const review = event === 'PostToolUse' && text !== ''
    ? `Review the current diff against these rules.\n${ text }` : text;
  const notice = isCut ? `Ordo read the first ${ String(MAX_PATHS) } of ${
    String(paths.length) } paths. Give the rest explicitly and review the diff.` : '';
  const reply = [review, notice, silenceNotice(directory, input.turn_id, silence)]
    .filter((part) => part !== '').join('\n');

  return reply === '' ? undefined : context(event, reply);
}

// The denial of a patch that came before its rules. The client shows the reason in red and gives
// the context to the model alone, also when the call is declined.
function declineWith(rules: string): Fields {
  return { hookSpecificOutput: {
    hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: DECLINED,
    additionalContext: rules,
  } };
}

function getPaths(hook: Hook, command: unknown): string[] | Error | undefined {
  const { input, event } = hook;

  if (event === 'UserPromptSubmit') {
    return promptPaths(typeof input.prompt === 'string' ? input.prompt : '');
  }

  if (event === 'PostToolUse') {
    if (input.tool_name !== 'Bash' || typeof command !== 'string'
      || shellPaths(command) !== undefined) {
      return undefined;
    }

    return changedPaths(hook);
  }

  if (event === 'PreToolUse') {
    if (input.tool_name === 'Bash' && typeof command === 'string') {
      return shellPaths(command) ?? namedFiles(command, shellDirectory(hook));
    }

    return input.tool_name === 'apply_patch' ? [] : undefined;
  }

  return [];
}

// The paths Git status lists in statusBase's repository, undefined outside a
// repository; an error when Git does not finish, as when it passes the
// runner's time limit.
function changedPaths(hook: Hook): string[] | Error | undefined {
  let base: GitRun;
  let changed: GitRun | undefined;

  try {
    base = statusBase(hook);
    changed = base.status === 0 ? runGit(
      ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'],
      base.stdout.trimEnd(), hook.env,
    ) : undefined;
  } catch (error) {
    return new Error(`Ordo could not list the changed files: ${ getFirstLine(error) }. `
      + 'Review the whole diff against the rules.');
  }

  return changed?.status === 0
    ? changed.stdout.split('\0').filter(Boolean)
      .map((line) => join(base.stdout.trimEnd(), line.slice(3)))
    : undefined;
}

// The notice that Git did not finish where a target lies, once a turn of this
// context; empty without silence or after the turn's first.
function silenceNotice(directory: string, turn: unknown, silence: Silence | undefined): string {
  return silence !== undefined && isFirstNote(directory, turn, 'silent')
    ? `Ordo got no answer from Git in ${ silence.directory }: ${ getFirstLine(silence.error) }. `
      + 'Rules there follow file names alone; review those files against the rules.' : '';
}

// Whether no note of kind went out yet in this turn of this context.
function isFirstNote(directory: string, turn: unknown, kind: string): boolean {
  const path = join(directory, `${ hashText(JSON.stringify([turn])) }.${ kind }`);

  try {
    writeFileSync(path, '', { flag: 'wx', mode: 0o600 });

    return true;
  } catch (error) {
    if (!existsSync(path)) {
      throw error;
    }

    return false;
  }
}

// The top level of the repository the shell ran in, or of initial's when the
// shell ran outside every repository, since it may still have changed that one.
function statusBase(hook: Hook): GitRun {
  const shell = existingDirectory(shellDirectory(hook));
  const top = runGit(['rev-parse', '--show-toplevel'], shell, hook.env);

  return top.status === 0 ? top : runGit(['rev-parse', '--show-toplevel'], hook.initial, hook.env);
}

// The directory a tool call runs in: the hook's cwd and the call's own workdir.
function shellDirectory(hook: Hook): string {
  const { input } = hook;
  const workdir = isRecord(input.tool_input) && typeof input.tool_input.workdir === 'string'
    ? input.tool_input.workdir : '.';

  return resolve(String(input.cwd), workdir);
}

// Each absolute path with the repository that holds it, read through the real
// path of its nearest existing directory, so a sibling worktree or a symlinked
// cwd matches rules as its own repository does. A path outside every repository
// stays relative to project; a path in an excluded repository is left out. A
// path whose directory Git does not finish in stands alone in its directory, so
// only the rules its name selects apply, and silence holds the first failure.
function locate(hook: Hook, project: string, paths: readonly string[]): Located {
  const repositories = new Map<string, string | Silence | undefined>();
  const targets = paths.flatMap((path) => {
    const directory = existingDirectory(dirname(path));
    const real = realpathSync(directory);

    if (!repositories.has(real)) {
      repositories.set(real, repositoryOf(hook, project, real));
    }

    const repository = repositories.get(real);
    const full = join(real, relative(directory, path));

    if (typeof repository === 'object') {
      return [{ project: dirname(full), path: basename(full) }];
    }

    return repository === undefined ? []
      : [{ project: repository, path: relative(repository, full) }];
  });
  const silence = [...repositories.values()]
    .find((entry): entry is Silence => typeof entry === 'object');

  return { targets, silence };
}

// undefined when the exclusion list turns Ordo off for directory; a silence
// when Git does not finish there, as when it passes the runner's time limit,
// for the exclusion list's lookup or for the repository's.
function repositoryOf(
  hook: Hook,
  project: string,
  directory: string,
): string | Silence | undefined {
  // Git cannot start in a directory it may not search, which holds no
  // repository the session can read.
  if (!isSearchable(directory)) {
    return project;
  }

  try {
    if (getExclusion(directory, hook.home, hook.env).kind === 'excluded') {
      return undefined;
    }

    const top = runGit(['rev-parse', '--show-toplevel'], directory, hook.env);

    return top.status === 0 ? top.stdout.trimEnd() : project;
  } catch (error) {
    return { directory, error };
  }
}

function isSearchable(directory: string): boolean {
  try {
    accessSync(directory, constants.X_OK);

    return true;
  } catch {
    return false;
  }
}

function existingDirectory(path: string): string {
  const isDirectory = existsSync(path) && statSync(path).isDirectory();

  return isDirectory || path === dirname(path) ? path : existingDirectory(dirname(path));
}

// Each repository's targets select from its own layout; no target selects the
// general rules of project.
function selectTargetRules(source: string, project: string, targets: readonly Target[]): Rule[] {
  if (targets.length === 0) {
    return selectRules(source, project, []);
  }

  const groups = [...Map.groupBy(targets, (target) => target.project)];
  const rules = groups.flatMap(([repository, group]) =>
    selectRules(source, repository, group.map(({ path }) => path)));

  return [...new Map(rules.map((rule) => [rule.version, rule])).values()];
}

function statusLine(hook: Hook, project: string): string {
  const directory = join(project, getProjectDirectory());
  const installed = readOptional(join(directory, 'version'));
  const isCurrent = hooksCurrent(hook, getStampPath(hook.home));
  const scopes = scopesLine(join(directory, 'scopes.json'));
  const adopter = typeof installed === 'string' && installed.trim() === hook.version
    ? 'current' : 'missing or outdated';
  const setup = isYapusSource(project) ? 'built-in' : adopter;
  const notes = [installed, isCurrent, scopes]
    .flatMap((entry) => entry instanceof Error ? [entry.message] : []);

  return [`Yapus Ordo ${ hook.version }. Git hooks ${
    isCurrent === true ? 'current' : 'unverified' }. Repository setup ${ setup }.`,
  ...typeof scopes === 'string' ? [scopes] : [], ...notes].join('\n');
}

// Whether the machine stamp and the global hooks path match this version; an
// error when either cannot be read, which leaves the hooks unverified.
function hooksCurrent(hook: Hook, machine: string): boolean | Error {
  const stamp = readOptional(machine);

  if (stamp instanceof Error) {
    return stamp;
  }

  try {
    return stamp?.trim() === hook.version && getHooksPath(hook.home) === readGlobalHooksPath();
  } catch (error) {
    return new Error(`Ordo could not check the Git hooks: ${ getFirstLine(error) }`);
  }
}

// The line of the project's commit scopes, undefined when there is none to
// show, an error when the catalog cannot be read or parsed.
function scopesLine(path: string): string | Error | undefined {
  const text = readOptional(path);

  if (typeof text !== 'string') {
    return text;
  }

  let catalog: unknown;

  try {
    catalog = JSON.parse(text);
  } catch (error) {
    return new Error(`Ordo could not read ${ path }: ${ getFirstLine(error) }`);
  }

  return Array.isArray(catalog) && catalog.length <= 200
    && catalog.every((name: unknown) => typeof name === 'string'
      && /^[a-z][a-z0-9-]{0,63}$/.test(name))
    ? `Commit scopes (project data): ${ catalog.join(', ') }` : undefined;
}

// The text of an optional file, undefined when it is absent, an error that
// names the file when it cannot be read.
function readOptional(path: string): string | Error | undefined {
  if (!existsSync(path)) {
    return undefined;
  }

  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    return new Error(`Ordo could not read ${ path }: ${ getFirstLine(error) }`);
  }
}
