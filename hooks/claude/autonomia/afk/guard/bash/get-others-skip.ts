import type { Word } from '../../../../../shared/gh/shell/split-commands.ts';
import { guardReasons } from './guard-reasons.ts';
import {
  DOCKER_VALUED_OPTIONS,
  GIT_VALUED_OPTIONS,
  isOption,
  isShortOptions,
  readOperands,
  readOptionValue,
  readSubcommand,
  type Command,
} from './read-command.ts';

const { others } = guardReasons;

interface CurlCluster {
  readonly hasData: boolean;
  readonly method: Word | undefined;
}

const GET = 'GET';
// Only the action word of a gh command decides whether it reads, never an
// argument: the action follows its group (`gh pr view`), and the subgroup
// of a group that has them (`gh repo deploy-key list`); a word that is no
// known group is the action itself (`gh status`). So `gh workflow run checks`
// is a run and `gh pr merge list` a merge, whatever their arguments read. An
// action not listed as a read, or a group gh adds later, skips.
const GH_READ_WORDS: readonly string[] = ['view', 'list', 'status', 'diff', 'checks'];
// The group whose every action reads: code, commits, issues, prs and repos.
const GH_SEARCH = 'search';
const GH_GROUPS: ReadonlyMap<string, readonly string[]> = new Map([
  ['alias', []], ['attestation', []], ['auth', []], ['cache', []],
  ['codespace', ['ports']], ['config', []], ['extension', []], ['gist', []], ['gpg-key', []],
  ['issue', []], ['label', []], ['org', []], ['pr', []], ['project', []], ['release', []],
  ['repo', ['deploy-key', 'autolink', 'gitignore', 'license']], ['ruleset', []], ['run', []],
  ['secret', []], ['ssh-key', []], ['variable', []], ['workflow', []],
]);
// The options of gh before its action that take the next word as value.
const GH_VALUED_OPTIONS: readonly string[] = ['-R', '--repo'];
const GH_METHOD_OPTIONS: readonly string[] = ['-X', '--method'];
const GH_FIELD_OPTION = /^(?:-[fF]|--(?:raw-)?field(?:=|$)|--input(?:=|$))/u;
const PUBLISH_PROGRAMS: readonly string[] = ['npm', 'pnpm', 'yarn', 'cargo'];
const PUBLISH_COMMAND_WORDS = 2;
const PUBLISH = 'publish';
// A copy operand with a colon before its first slash names another machine:
// `host:dir`, `user@host:dir`, `rsync://host/dir`.
const REMOTE_OPERAND = /^[^/]*:/u;
const CURL_METHOD_OPTIONS: readonly string[] = ['-X', '--request'];
const CURL_DATA_OPTION = /^--(?:data|data-[a-z]+|json|form|form-string|upload-file)(?:=|$)/u;
const CURL_DATA_LETTERS = 'dFT';
const CURL_METHOD_LETTER = 'X';
// The short options of curl that take the rest of their word or the next
// word as value, so the letters after one are no options.
const CURL_VALUED_LETTERS = 'AbcCDeEHKmoPQrtuUwxyYz';
const WGET_METHOD_OPTIONS: readonly string[] = ['--method'];
const WGET_DATA_OPTION = /^--(?:post|body)-(?:data|file)(?:=|$)/u;

// Why a command sends a change off the machine, which affects other people,
// or undefined: git push and send-email, a gh command that writes, a
// publish, ssh, a copy to another machine, a curl or wget request other than
// a plain GET, a docker push.
export function getOthersSkip(command: Command): string | undefined {
  switch (command.name) {
    case 'git':
      return getGitSkip(command);
    case 'gh':
      return getGhSkip(command);
    case 'ssh':
      return others.ssh;
    case 'scp':
    case 'rsync':
      return isRemoteTarget(command.args) ? others.remoteCopy : undefined;
    case 'curl':
      return isCurlUpload(command.args) ? others.upload : undefined;
    case 'wget':
      return isWgetUpload(command.args) ? others.upload : undefined;
    case 'docker':
      return getDockerSkip(command);
    default:
      return PUBLISH_PROGRAMS.includes(command.name) && isPublish(command)
        ? others.publish
        : undefined;
  }
}

function getGitSkip(command: Command): string | undefined {
  const subcommand = readSubcommand(command, GIT_VALUED_OPTIONS)?.name;

  if (subcommand === 'push') {
    return others.gitPush;
  }

  return subcommand === 'send-email' ? others.gitSendEmail : undefined;
}

function getGhSkip(command: Command): string | undefined {
  const subcommand = readSubcommand(command, []);

  if (subcommand === undefined) {
    return undefined;
  }

  if (subcommand.name === 'api') {
    return isGhApiRead(subcommand.args) ? undefined : others.ghApi;
  }

  const words = readOperands(command.args, GH_VALUED_OPTIONS).map(({ text }) => text);

  return words[0] === GH_SEARCH || GH_READ_WORDS.includes(readGhAction(words))
    ? undefined : others.gh;
}

// The action word of a gh command, after its group and subgroup.
function readGhAction([first = '', second = '', third = '']: readonly string[]): string {
  const subgroups = GH_GROUPS.get(first);

  if (subgroups === undefined) {
    return first;
  }

  return subgroups.includes(second) ? third : second;
}

function isGhApiRead(args: readonly Word[]): boolean {
  const method = readOptionValue(args, GH_METHOD_OPTIONS);

  return isGet(method) && !args.some(({ text }) => GH_FIELD_OPTION.test(text));
}

function isPublish(command: Command): boolean {
  return readOperands(command.args, [])
    .slice(0, PUBLISH_COMMAND_WORDS)
    .some(({ text }) => text === PUBLISH);
}

function isRemoteTarget(args: readonly Word[]): boolean {
  const target = args.findLast(({ text }) => !isOption(text));

  return target !== undefined && REMOTE_OPERAND.test(target.text);
}

function isCurlUpload(args: readonly Word[]): boolean {
  let method = readOptionValue(args, CURL_METHOD_OPTIONS);

  for (const [index, word] of args.entries()) {
    const cluster = readCurlCluster(word, args[index + 1]);

    if (CURL_DATA_OPTION.test(word.text) || cluster.hasData) {
      return true;
    }

    method = cluster.method ?? method;
  }

  return !isGet(method);
}

// The short options of a curl word: whether one of them sends data, and the
// method of a `-X` among them (`-sXPOST`, `-sX POST`).
function readCurlCluster(word: Word, next: Word | undefined): CurlCluster {
  const letters = isShortOptions(word.text) ? word.text.slice(1) : '';

  for (let position = 0; position < letters.length; position += 1) {
    const letter = letters.charAt(position);
    const rest = letters.slice(position + 1);

    if (CURL_DATA_LETTERS.includes(letter)) {
      return { hasData: true, method: undefined };
    }

    if (letter === CURL_METHOD_LETTER) {
      return {
        hasData: false,
        method: rest === '' ? next : { text: rest, isLiteral: word.isLiteral },
      };
    }

    if (CURL_VALUED_LETTERS.includes(letter)) {
      break;
    }
  }

  return { hasData: false, method: undefined };
}

function isWgetUpload(args: readonly Word[]): boolean {
  return args.some(({ text }) => WGET_DATA_OPTION.test(text))
    || !isGet(readOptionValue(args, WGET_METHOD_OPTIONS));
}

function getDockerSkip(command: Command): string | undefined {
  const subcommand = readSubcommand(command, DOCKER_VALUED_OPTIONS);
  const action = subcommand?.name === 'image' ? readSubcommand(subcommand, []) : subcommand;

  return action?.name === 'push' ? others.dockerPush : undefined;
}

// No method given, or GET written literally in any case.
function isGet(method: Word | undefined): boolean {
  return method === undefined || (method.isLiteral && method.text.toUpperCase() === GET);
}
