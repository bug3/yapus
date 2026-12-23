import { posix } from 'node:path';
import { execWithInput } from '../../../hooks/shared/spawn/spawn-with-input.ts';
import { getGitEnv } from '../../helpers/run-git.ts';

const MARKETPLACE = '.claude-plugin/marketplace.json';
const MANIFEST = '.claude-plugin/plugin.json';
const RUNTIME_LINK = 'runtime';
const LINK_MODE = '120000';
const PROGRAM_DIRECTORY = 'hooks';
const PROGRAM_ENTRY = 'main.ts';
const RUNNER = `${ PROGRAM_DIRECTORY }/run.sh`;
// The program run.sh preloads into every program it starts.
const RUNNER_PRELOAD = 'node-check';
const INSTALLER = 'ordo/machine';
const INSTALLED_FILES = 'hooks/ordo/machine/hook-files.json';
const CODE_EXTENSION = '.ts';
const MAIN_BRANCH = 'main';
const PREVIOUS_COMMIT = 'HEAD~1';
const MISSING_BASE_HINT = 'fetch the full history or set YAPUS_VERSIONS_BASE';
// `run.sh" <program>` in a command, and `run.sh\" <program>` inside JSON.
const RUN_COMMAND = /run\.sh\\?" ([a-z0-9][a-z0-9/-]*)/g;
// A program a text names in a command, such as 'claude/orchestra/hunt/count'.
const PROGRAM_STRING = /['"`]((?:claude|ordo|git)\/[a-z0-9/-]+)['"`]/g;
// The pattern of tests/repository/hook-imports/get-crossing-imports.ts.
const RELATIVE_IMPORT = /(?:from|import)\s*\(?\s*'(\.{1,2}\/[^']+)'/g;
// `join(import.meta.dirname, '<part>', ...)`: its parts up to the first one
// that is not a string literal.
const OWN_LOCATION_JOIN = /join\(\s*import\.meta\.dirname((?:\s*,\s*'[^']*')*)/g;
const STRING_LITERAL = /'([^']*)'/g;
const LISTING_LINE = /^(\d+) blob ([0-9a-f]+)\t(.+)$/s;
const BATCH_HEADER = /^([0-9a-f]+) blob (\d+)$/;
const TIMEOUT_MS = 10000;
const MAX_BUFFER = 256 * 1024 * 1024;

interface TreeFile {
  readonly id: string;
  readonly mode: string;
  readonly text: string;
}

type Tree = ReadonlyMap<string, TreeFile>;

interface Sides {
  readonly base: Tree;
  readonly head: Tree;
}

type Base =
  | { readonly kind: 'found'; readonly commit: string }
  | { readonly kind: 'missing'; readonly name: string };

interface Plugin {
  readonly name: string;
  readonly source: string;
  readonly version: string;
}

// The files a walk over one side has reached, and the programs it has added,
// so a program named twice or in a cycle is added once.
interface Walk {
  readonly reach: Set<string>;
  readonly programs: Set<string>;
}

// Every plugin the marketplace lists both at the base and at HEAD, with the
// same version on both sides, whose reach holds a file that differs between
// the two in content or mode, as
// "<plugin>: <file> changed and the version stays <version>".
// A plugin's reach on one side: every file under its directory, with the
// files each of its links leads to, the runtime link not followed; and, with a
// runtime link alone: hooks/run.sh; for the program run.sh preloads and each
// program a `run.sh"` command in those files names, or a reached module names
// as a path string, its main.ts with the closure of its relative imports, the
// non-code files directly beside each module of that closure and the files
// each module of it names by a path joined from its own location; for
// ordo/machine, the files it installs.
// The base is givenBase, else the merge base of HEAD and main, else HEAD~1 when
// that merge base is HEAD; a base that is not a commit is the one problem.
// Reads the repository at root with git and writes nothing.
export function getVersionProblems(root: string, givenBase: string | undefined): string[] {
  const base = findBase(root, givenBase);

  if (base.kind === 'missing') {
    return [
      `versions: the base ${ base.name } is not a commit in this repository; ${ MISSING_BASE_HINT }`,
    ];
  }

  const sides = { base: readTree(root, base.commit), head: readTree(root, 'HEAD') };
  const basePlugins = readPlugins(sides.base);

  return readPlugins(sides.head).flatMap((plugin) => {
    const before = basePlugins.find(({ name }) => name === plugin.name);

    return before === undefined ? [] : getPluginProblems(sides, before, plugin);
  });
}

function findBase(root: string, givenBase: string | undefined): Base {
  if (givenBase !== undefined && givenBase !== '') {
    return findCommit(root, givenBase);
  }

  const mergeBase = runGitText(root, ['merge-base', 'HEAD', MAIN_BRANCH]);

  if (mergeBase === undefined) {
    return { kind: 'missing', name: `merge-base of HEAD and ${ MAIN_BRANCH }` };
  }

  return mergeBase === runGitText(root, ['rev-parse', 'HEAD'])
    ? findCommit(root, PREVIOUS_COMMIT)
    : { kind: 'found', commit: mergeBase };
}

function findCommit(root: string, revision: string): Base {
  const commit = runGitText(root, ['rev-parse', '--verify', '--quiet', `${ revision }^{commit}`]);

  return commit === undefined ? { kind: 'missing', name: revision } : { kind: 'found', commit };
}

function getPluginProblems(sides: Sides, before: Plugin, after: Plugin): string[] {
  if (before.version !== after.version) {
    return [];
  }

  const baseReach = getReach(sides.base, before.source);
  const reach = new Set([...baseReach, ...getReach(sides.head, after.source)]);

  return [...reach]
    .filter((path) => isChanged(sides.base.get(path), sides.head.get(path)))
    .sort()
    .map((path) => `${ after.name }: ${ path } changed and the version stays ${ after.version }`);
}

function isChanged(before: TreeFile | undefined, after: TreeFile | undefined): boolean {
  return before?.id !== after?.id || before?.mode !== after?.mode;
}

function getReach(tree: Tree, source: string): Set<string> {
  const pluginFiles = getPluginFiles(tree, source);

  if (tree.get(`${ source }/${ RUNTIME_LINK }`)?.mode !== LINK_MODE) {
    return new Set(pluginFiles);
  }

  const walk = { reach: new Set([...pluginFiles, RUNNER]), programs: new Set<string>() };

  addProgram(tree, RUNNER_PRELOAD, walk);
  pluginFiles
    .flatMap((path) => matchNames(tree, path, RUN_COMMAND))
    .forEach((program) => {
      addProgram(tree, program, walk);
    });

  return walk.reach;
}

// The files under source, and those each link under it leads to, such as
// ordo's standards; the runtime link leads to every hook, which the programs
// reach instead.
function getPluginFiles(tree: Tree, source: string): string[] {
  const runtimeLink = `${ source }/${ RUNTIME_LINK }`;
  const files = getFilesAt(tree, source);
  const linked = files
    .filter((path) => path !== runtimeLink && tree.get(path)?.mode === LINK_MODE)
    .flatMap((link) => getFilesAt(tree, getLinkTarget(tree, link)));

  return [...files, ...linked];
}

function getLinkTarget(tree: Tree, link: string): string {
  return posix.join(posix.dirname(link), tree.get(link)?.text ?? '');
}

// The file at target, or every file under it when it is a directory.
function getFilesAt(tree: Tree, target: string): string[] {
  return [...tree.keys()].filter((path) => path === target || path.startsWith(`${ target }/`));
}

function addProgram(tree: Tree, program: string, walk: Walk): void {
  if (walk.programs.has(program)) {
    return;
  }

  walk.programs.add(program);

  const entry = `${ PROGRAM_DIRECTORY }/${ program }/${ PROGRAM_ENTRY }`;
  const modules = [...getClosure(tree, entry, new Set())];

  [
    ...modules,
    ...getNeighbors(tree, modules),
    ...getJoinedFiles(tree, modules),
    ...getInstalledFiles(tree, program),
  ].forEach((path) => walk.reach.add(path));
  modules
    .flatMap((path) => matchNames(tree, path, PROGRAM_STRING))
    .forEach((name) => {
      addProgram(tree, name, walk);
    });
}

function getClosure(tree: Tree, path: string, closure: Set<string>): Set<string> {
  const file = tree.get(path);

  if (file === undefined || closure.has(path)) {
    return closure;
  }

  closure.add(path);
  [...file.text.matchAll(RELATIVE_IMPORT)]
    .map(([, specifier]) => posix.join(posix.dirname(path), specifier ?? ''))
    .forEach((target) => getClosure(tree, target, closure));

  return closure;
}

// The non-code files in the directory of a code module, not in its
// subdirectories.
function getNeighbors(tree: Tree, modules: readonly string[]): string[] {
  const directories = new Set(modules.filter(isCode).map((path) => posix.dirname(path)));

  return [...tree.keys()].filter((path) => !isCode(path) && directories.has(posix.dirname(path)));
}

// The file, or every file under the directory, that a module names by a path
// joined from its own location, such as the gh gate's catalogs; a join that
// ends in a name built at run time, such as ordo's templates, names the
// directory its literal parts lead to.
function getJoinedFiles(tree: Tree, modules: readonly string[]): string[] {
  return modules.flatMap((path) => matchNames(tree, path, OWN_LOCATION_JOIN)
    .map((parts) => posix.join(posix.dirname(path), ...matchLiterals(parts)))
    .flatMap((target) => getFilesAt(tree, target)));
}

function matchLiterals(parts: string): string[] {
  return [...parts.matchAll(STRING_LITERAL)].map(([, part]) => part ?? '');
}

// ordo/machine copies each file of its list into a machine, as installed
// files and nothing more: no closure and no neighbors.
function getInstalledFiles(tree: Tree, program: string): string[] {
  if (program !== INSTALLER) {
    return [];
  }

  const listed = parseJson(tree.get(INSTALLED_FILES)?.text);

  return Array.isArray(listed)
    ? listed.map((entry) => `${ PROGRAM_DIRECTORY }/${ String(entry) }`)
    : [];
}

function matchNames(tree: Tree, path: string, pattern: RegExp): string[] {
  const text = tree.get(path)?.text ?? '';

  return [...text.matchAll(pattern)].map(([, name]) => name ?? '');
}

function isCode(path: string): boolean {
  return path.endsWith(CODE_EXTENSION);
}

function readPlugins(tree: Tree): Plugin[] {
  const entries = getField(parseJson(tree.get(MARKETPLACE)?.text), 'plugins');

  return Array.isArray(entries)
    ? entries.flatMap((entry: unknown) => readPlugin(tree, entry))
    : [];
}

// The marketplace check names an entry without a name, a ./ source or a
// version; this check skips it.
function readPlugin(tree: Tree, entry: unknown): Plugin[] {
  const name = getField(entry, 'name');
  const source = getField(entry, 'source');

  if (typeof name !== 'string' || typeof source !== 'string' || !source.startsWith('./')) {
    return [];
  }

  const directory = posix.normalize(source);
  const manifest = parseJson(tree.get(`${ directory }/${ MANIFEST }`)?.text);
  const version = getField(manifest, 'version');

  return typeof version === 'string' ? [{ name, source: directory, version }] : [];
}

// Every file of the repository at revision, read with one listing and one
// batch, since a link of a plugin may lead anywhere in it.
function readTree(root: string, revision: string): Tree {
  const listing = runGit(root, ['ls-tree', '-r', '-z', revision], '');
  const blobs = listing
    .toString('utf8')
    .split('\0')
    .map((line) => LISTING_LINE.exec(line))
    .flatMap((match) => match === null ? [] : [toBlob(match)]);
  const texts = readBlobs(root, [...new Set(blobs.map(({ id }) => id))]);

  return new Map(blobs.map(({ id, mode, path }) => [
    path,
    { id, mode, text: texts.get(id) ?? '' },
  ]));
}

function toBlob([, mode, id, path]: RegExpExecArray): { id: string; mode: string; path: string } {
  return { id: id ?? '', mode: mode ?? '', path: path ?? '' };
}

// `git cat-file --batch` prints "<id> blob <size>", the content and a newline
// for each id.
function readBlobs(root: string, ids: readonly string[]): Map<string, string> {
  const output = runGit(root, ['cat-file', '--batch'], ids.map((id) => `${ id }\n`).join(''));
  const texts = new Map<string, string>();
  let offset = 0;

  while (offset < output.length) {
    const headerEnd = output.indexOf('\n', offset);
    const header = BATCH_HEADER.exec(output.toString('utf8', offset, headerEnd));

    if (header === null) {
      throw new Error(`git cat-file printed no blob header at byte ${ String(offset) }`);
    }

    const contentEnd = headerEnd + 1 + Number(header[2]);

    texts.set(header[1] ?? '', output.toString('utf8', headerEnd + 1, contentEnd));
    offset = contentEnd + 1;
  }

  return texts;
}

// The trimmed stdout of git, or undefined when git exits with a failure, as it
// does for a revision that names no commit.
function runGitText(root: string, args: readonly string[]): string | undefined {
  try {
    return runGit(root, args, '').toString('utf8').trim();
  } catch (error) {
    if (typeof getField(error, 'status') === 'number') {
      return undefined;
    }

    throw error;
  }
}

function runGit(root: string, args: readonly string[], input: string): Buffer {
  return execWithInput('git', args, {
    cwd: root,
    env: getGitEnv(process.env),
    input,
    maxBuffer: MAX_BUFFER,
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: TIMEOUT_MS,
  });
}

function parseJson(text: string | undefined): unknown {
  if (text === undefined) {
    return undefined;
  }

  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function getField(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
