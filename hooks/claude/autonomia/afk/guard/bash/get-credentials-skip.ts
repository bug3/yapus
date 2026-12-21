import { join, matchesGlob, sep } from 'node:path';
import { CODEX_FOLDER } from '../../../../../shared/store/layout/harness-homes.ts';
import { guardReasons } from './guard-reasons.ts';
import {
  DOCKER_VALUED_OPTIONS,
  GIT_VALUED_OPTIONS,
  readSubcommand,
  type Command,
} from './read-command.ts';
import { foldCase } from './resolve-path-word.ts';

const { credentials } = guardReasons;

// The subcommands of each program that touch credentials.
const CREDENTIAL_SUBCOMMANDS: ReadonlyMap<string, readonly string[]> = new Map([
  ['gh', ['auth']],
  ['aws', ['configure']],
  ['gcloud', ['auth']],
  ['npm', ['login', 'adduser', 'add-user']],
  ['docker', ['login']],
  ['claude', ['auth', 'setup-token']],
  ['codex', ['login', 'logout']],
]);
// The options before the subcommand that take the next word as value.
const VALUED_OPTIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ['aws', ['--profile', '--region', '--output', '--endpoint-url', '--query', '--ca-bundle']],
  ['gcloud', ['--project', '--account', '--configuration', '--verbosity', '--format']],
  ['docker', DOCKER_VALUED_OPTIONS],
]);
const CREDENTIAL_PROGRAMS: readonly string[] = ['ssh-keygen', 'ssh-add'];
const GPG_PROGRAMS: readonly string[] = ['gpg', 'gpg2'];
// A gpg command that makes, changes, lists, imports or exports keys.
const GPG_KEY_OPTION = /^--(?:[a-z-]*key[a-z-]*|import|export|passwd|change-passphrase|gen-revoke|generate-revocation)$/u;
// The security subcommands that read or change the keychain.
const KEYCHAIN_SUBCOMMAND = /key|password|certificate|identit|^export$|^import$/u;
const GIT_CREDENTIAL = 'credential';
const BRACE_OPEN = '{';
const BRACE_CLOSE = '}';
const BRACE_COMMA = ',';
// The most patterns a brace expansion may give and be read; past it a word
// is taken as one that may name credentials.
const MAX_PATTERNS = 64;
// The directories and files under the home directory that hold credentials.
const CREDENTIAL_DIRECTORIES: readonly string[] = [
  '.ssh', '.aws', CODEX_FOLDER, join('.config', 'gh'),
];
const CREDENTIAL_FILES: readonly string[] = ['.netrc', '.npmrc'];
// Where Codex keeps the plugins it installed, inside its directory of
// credentials: programs and texts, a run's own record and finish programs
// among them, and no credentials.
const CODEX_PLUGINS = join(CODEX_FOLDER, 'plugins', 'cache');

// Why a command touches credentials or authentication, or undefined: a
// keychain subcommand of security, gh auth, git credential, ssh-keygen,
// ssh-add, a gpg key command, aws configure, gcloud auth, npm login and
// adduser, docker login, claude auth, claude setup-token, codex login and
// codex logout.
export function getCredentialsSkip(command: Command): string | undefined {
  return touchesCredentials(command) ? credentials.command : undefined;
}

// The places of credentials under a home directory.
export interface CredentialPlaces {
  readonly directories: readonly string[];
  readonly files: readonly string[];
}

// The directories and files of credentials under `home`, each as written and
// with its links resolved by `toReal`, which resolves these few places alone
// and lists no directory.
export function listCredentialPlaces(
  home: string,
  toReal: (written: string) => string,
): CredentialPlaces {
  const places = (names: readonly string[]): readonly string[] => names
    .flatMap((name) => [join(home, name), toReal(join(home, name))]);

  return { directories: places(CREDENTIAL_DIRECTORIES), files: places(CREDENTIAL_FILES) };
}

// Whether an absolute path lies in a directory of credentials under `home`
// or is one of its files of credentials, each named as written or with its
// links resolved by `toReal`, as the path was, without regard to case where
// the file system ignores it. A path among Codex's installed plugins is none.
export function isCredentialPath(
  path: string,
  home: string,
  toReal: (written: string) => string,
): boolean {
  const folded = foldCase(path);
  const { directories, files } = listCredentialPlaces(home, toReal);

  return !isCodexPlugin(folded, home, toReal)
    && (directories.some((directory) => isSelfOrInside(folded, foldCase(directory)))
      || files.some((file) => foldCase(file) === folded));
}

// The place of credentials under `home` that a glob pattern, an absolute
// path, can match, itself or a path under it, by matching the pattern against
// these few places alone, listing no directory, without regard to case where
// the file system ignores it; undefined when it can match none, as a pattern
// that stays among Codex's installed plugins does. A pattern whose braces give
// more than MAX_PATTERNS patterns is not read and is returned itself, as one
// that may name credentials: a brace list that long is no ordinary work.
export function matchCredentialPlace(
  pattern: string,
  home: string,
  toReal: (written: string) => string,
): string | undefined {
  const expanded = expandBraces(foldCase(pattern));

  if (expanded.length > MAX_PATTERNS) {
    return pattern;
  }

  const patterns = expanded.filter((each) => !isCodexPlugin(each, home, toReal))
    .map((each) => each.split(sep));
  const { directories, files } = listCredentialPlaces(home, toReal);

  return [...directories, ...files].find((place) => {
    const placeParts = foldCase(place).split(sep);

    return patterns.some((parts) => parts.length >= placeParts.length
      && matchesGlob(placeParts.join(sep), parts.slice(0, placeParts.length).join(sep)));
  });
}

// The patterns a brace list stands for, so a list whose alternatives hold a
// separator (`~/{.gitconfig,.ssh/config}`) is matched whole and not cut by
// the split into parts. As bash expands them, a brace with no comma at its
// top level stays with its inner lists expanded (`{{a,b}}` gives `{a}` and
// `{b}`), and one left open stays as text before the lists after it are
// expanded (`{{a,b}` gives `{a` and `{b`). The expansion stops one past
// MAX_PATTERNS, so a caller can tell that it stopped.
function expandBraces(pattern: string): readonly string[] {
  const open = pattern.indexOf(BRACE_OPEN);

  if (open < 0) {
    return [pattern];
  }

  const close = findBraceClose(pattern, open);

  if (close < 0) {
    return expandBraces(pattern.slice(open + 1))
      .map((rest) => `${ pattern.slice(0, open + 1) }${ rest }`);
  }

  const head = pattern.slice(0, open);
  const alternatives = splitTopLevel(pattern.slice(open + 1, close));
  const tails = expandBraces(pattern.slice(close + 1));
  const bodies = alternatives.length < 2
    ? expandBraces(pattern.slice(open + 1, close))
      .map((inner) => `${ BRACE_OPEN }${ inner }${ BRACE_CLOSE }`)
    : alternatives.flatMap((alternative) => expandBraces(alternative));

  return bodies.flatMap((body) => tails.map((tail) => `${ head }${ body }${ tail }`))
    .slice(0, MAX_PATTERNS + 1);
}

// The index of the brace that closes the one at `open`, or -1.
function findBraceClose(pattern: string, open: number): number {
  let depth = 0;

  for (let index = open; index < pattern.length; index += 1) {
    const character = pattern.charAt(index);

    depth += character === BRACE_OPEN ? 1 : 0;
    depth -= character === BRACE_CLOSE ? 1 : 0;

    if (depth === 0) {
      return index;
    }
  }

  return -1;
}

// The alternatives of a brace's body, split at its top-level commas.
function splitTopLevel(body: string): readonly string[] {
  const alternatives: string[] = [];
  let depth = 0;
  let start = 0;

  for (let index = 0; index < body.length; index += 1) {
    const character = body.charAt(index);

    depth += character === BRACE_OPEN ? 1 : 0;
    depth -= character === BRACE_CLOSE ? 1 : 0;

    if (character === BRACE_COMMA && depth === 0) {
      alternatives.push(body.slice(start, index));
      start = index + 1;
    }
  }

  return [...alternatives, body.slice(start)];
}

// Whether an absolute path is a place of credentials under `home` or holds
// one, as a directory a search reads through would: by comparing paths, the
// places named as written or with their links resolved by `toReal`, without
// regard to case where the file system ignores it, and listing no directory.
export function touchesCredentialPlace(
  path: string,
  home: string,
  toReal: (written: string) => string,
): boolean {
  const folded = foldCase(path);
  const { directories, files } = listCredentialPlaces(home, toReal);

  return isCredentialPath(path, home, toReal)
    || [...directories, ...files].some((place) => isSelfOrInside(foldCase(place), folded));
}

function touchesCredentials(command: Command): boolean {
  const { name } = command;

  if (CREDENTIAL_PROGRAMS.includes(name)) {
    return true;
  }

  if (GPG_PROGRAMS.includes(name)) {
    return command.args.some(({ text }) => GPG_KEY_OPTION.test(text));
  }

  if (name === 'security') {
    return KEYCHAIN_SUBCOMMAND.test(readSubcommand(command, [])?.name ?? '');
  }

  if (name === 'git') {
    return readSubcommand(command, GIT_VALUED_OPTIONS)?.name.startsWith(GIT_CREDENTIAL) === true;
  }

  const subcommand = readSubcommand(command, VALUED_OPTIONS.get(name) ?? [])?.name ?? '';

  return CREDENTIAL_SUBCOMMANDS.get(name)?.includes(subcommand) === true;
}

// Whether a path or a pattern, its case folded, lies among the plugins Codex
// installed under `home`, as written or with its links resolved by `toReal`.
function isCodexPlugin(
  folded: string,
  home: string,
  toReal: (written: string) => string,
): boolean {
  const plugins = join(home, CODEX_PLUGINS);

  return [plugins, toReal(plugins)].some((place) => isSelfOrInside(folded, foldCase(place)));
}

function isSelfOrInside(path: string, directory: string): boolean {
  return path === directory
    || path.startsWith(directory.endsWith(sep) ? directory : `${ directory }${ sep }`);
}
