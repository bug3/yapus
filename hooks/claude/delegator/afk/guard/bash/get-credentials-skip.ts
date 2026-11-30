import { join, sep } from 'node:path';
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
// The directories and files under the home directory that hold credentials.
const CREDENTIAL_DIRECTORIES: readonly string[] = ['.ssh', '.aws', join('.config', 'gh')];
const CREDENTIAL_FILES: readonly string[] = ['.netrc', '.npmrc'];

// Why a command touches credentials or authentication, or undefined: a
// keychain subcommand of security, gh auth, git credential, ssh-keygen,
// ssh-add, a gpg key command, aws configure, gcloud auth, npm login and
// adduser, docker login, claude auth and claude setup-token.
export function getCredentialsSkip(command: Command): string | undefined {
  return touchesCredentials(command) ? credentials.command : undefined;
}

// Whether an absolute path lies in a directory of credentials under `home`
// or is one of its files of credentials, each named as written or with its
// links resolved by `toReal`, as the path was, without regard to case where
// the file system ignores it.
export function isCredentialPath(
  path: string,
  home: string,
  toReal: (written: string) => string,
): boolean {
  const folded = foldCase(path);
  const places = (names: readonly string[]): readonly string[] => names
    .flatMap((name) => [join(home, name), toReal(join(home, name))])
    .map((place) => foldCase(place));

  return places(CREDENTIAL_DIRECTORIES).some((directory) => isSelfOrInside(folded, directory))
    || places(CREDENTIAL_FILES).includes(folded);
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

function isSelfOrInside(path: string, directory: string): boolean {
  return path === directory || path.startsWith(`${ directory }${ sep }`);
}
