import ts from 'typescript';
import { getDirectory, joinPath, normalizePath } from './normalize-path.ts';
import { CODE_EXTENSIONS } from './strip-comments.ts';

// The tree a file's names resolve against: its text files, every folder with
// the text files under it, every file name with the text files of that name,
// every link with the path it points to, and every plugin folder with the
// text files a copy of it holds.
export interface TreeIndex {
  files: ReadonlySet<string>;
  folders: ReadonlyMap<string, readonly string[]>;
  baseNames: ReadonlyMap<string, readonly string[]>;
  links: ReadonlyMap<string, string>;
  pluginFiles: ReadonlyMap<string, readonly string[]>;
}

// A text file: its path, its text and its text without comments.
export interface TextFile {
  path: string;
  text: string;
  code: string;
}

// A character of a name: a letter, a digit or an underscore of any script.
export const WORD = String.raw`\p{L}\p{N}_`;

// A constant of one of these names counts as the repository's root.
export const ROOT_NAMES: readonly string[] = ['REPO', 'REPOSITORY', 'REPO_ROOT', 'ROOT', 'SOURCE'];

const QUOTED = /['"`]([^'"`\n]{1,300})['"`]/gu;
const PATH_TOKEN = new RegExp(
  String.raw`(?<![${ WORD }@-])(?:\$\{[A-Z_]+\}/)?(?:\.{1,2}/)*`
    + String.raw`[${ WORD }.@-]+(?:/[${ WORD }.@-]+)+`,
  'gu',
);
const SEGMENTS = new RegExp(
  String.raw`(?:['"][${ WORD }.@-]+['"]\s*,\s*)+['"][${ WORD }.@-]+['"]`,
  'gu',
);
const SEGMENT = new RegExp(String.raw`['"]([${ WORD }.@-]+)['"]`, 'gu');
const HOOK_NAME = new RegExp(
  String.raw`(?<![${ WORD }./-])((?:claude|codex|ordo|git)(?:/[a-z0-9]+)+)(?![${ WORD }-])`,
  'gu',
);
const PLUGIN_FOLDER = /^(?:\.{1,2}\/)*plugins\/([a-z0-9-]+)\/?$/u;
const REPOSITORY_JOIN = /join\(\s*import\.meta\.dirname\s*((?:,\s*'\.\.(?:\/\.\.)*'\s*)+),?\s*\)/gu;
const PARENT_SEGMENT = /\.\./gu;
// A bare name such as '.gitignore' names a file of the repository's root
// only in a file that names that root; elsewhere it names a file of a
// temporary or a user's project.
const ROOT_WORD = new RegExp(
  String.raw`(?<![${ WORD }])(?:${ ROOT_NAMES.join('|') })(?![${ WORD }])`,
  'u',
);
// A plugin's command names a program from the plugin root, whose runtime
// link points at hooks/.
const PLUGIN_ROOT_FORMS: readonly string[] = ['${CLAUDE_PLUGIN_ROOT}/runtime/', '${PLUGIN_ROOT}/'];
const UNRESOLVED_STARTS: readonly string[] = ['http', 'node:', '/'];
const SPEC_SUFFIXES: readonly string[] = ['', '.ts', '.js', '/index.ts'];
const HOOKS = 'hooks';
const MAIN = 'main.ts';
// A folder counts as named when its path is three levels deep or more, such
// as a folder a program copies; a bare word such as 'end' names no folder.
const MIN_FOLDER_SLASHES = 2;
// A bare file name names the files sharing the most leading folders, two at
// least, with the file naming it.
const MIN_SHARED_FOLDERS = 2;

// The files a file reaches in one hop: the modules it imports, the hook
// programs it names, and the files and folders its quoted paths, path
// tokens, joined segments, plugin folders and bare file names name.
export function findHops(file: TextFile, tree: TreeIndex): string[] {
  const hops = new Set([
    ...findImports(file, tree),
    ...findRoutes(file, tree),
    ...findReferences(file, tree),
  ]);

  hops.delete(file.path);

  return [...hops];
}

// Whether a join from import.meta.dirname climbs from the file to the root.
export function namesRepositoryRoot(file: TextFile): boolean {
  const folder = getDirectory(file.path);

  return [...file.code.matchAll(REPOSITORY_JOIN)].some((match) => {
    const climbs = (match[1] ?? '').match(PARENT_SEGMENT)?.length ?? 0;

    return normalizePath(joinPath(folder, ...Array<string>(climbs).fill('..'))) === '.';
  });
}

function findImports(file: TextFile, tree: TreeIndex): string[] {
  if (!CODE_EXTENSIONS.some((extension) => file.path.endsWith(extension))) {
    return [];
  }

  return ts.preProcessFile(file.text, true, true).importedFiles
    .map(({ fileName }) => resolveSpec(file.path, fileName, tree))
    .filter((target) => target !== undefined);
}

function resolveSpec(path: string, spec: string, tree: TreeIndex): string | undefined {
  if (!spec.startsWith('.')) {
    return undefined;
  }

  const base = normalizePath(joinPath(getDirectory(path), spec));

  return SPEC_SUFFIXES.map((suffix) => `${ base }${ suffix }`).find((candidate) =>
    tree.files.has(candidate));
}

function findRoutes(file: TextFile, tree: TreeIndex): string[] {
  return [...file.code.matchAll(HOOK_NAME)]
    .map((match) => `${ HOOKS }/${ match[1] ?? '' }/${ MAIN }`)
    .filter((program) => tree.files.has(program));
}

function findReferences(file: TextFile, tree: TreeIndex): string[] {
  const literals = getLiterals(file.code);
  const isRootNamed = namesRepositoryRoot(file) || ROOT_WORD.test(file.code);
  const resolved = literals.flatMap((literal) => resolveLiteral(file.path, literal, tree)
    .filter((hit) => isRootNamed || literal.includes('/') || hit.includes('/')));
  const copied = literals.flatMap((literal) => {
    const plugin = PLUGIN_FOLDER.exec(literal)?.[1];

    return plugin === undefined ? [] : tree.pluginFiles.get(plugin) ?? [];
  });
  const named = literals
    .filter((literal) => !literal.includes('/'))
    .flatMap((literal) => getClosest(file.path, tree.baseNames.get(literal) ?? []));

  return [...resolved, ...copied, ...named];
}

function getLiterals(code: string): string[] {
  const quoted = [...code.matchAll(QUOTED)].map((match) => (match[1] ?? '').trim());
  const tokens = [...code.matchAll(PATH_TOKEN)].map(([token]) => token);

  return [...new Set([...quoted, ...tokens, ...getJoinedSegments(code)])];
}

// Paths a program builds from quoted segments, as
// join(dir, '..', 'hooks', 'main.ts'): without the parent steps, which often
// climb to the root, and with them, which can lead to a folder beside the
// file's.
function getJoinedSegments(code: string): string[] {
  return [...code.matchAll(SEGMENTS)].flatMap(([run]) => {
    const segments = [...run.matchAll(SEGMENT)].map((match) => match[1] ?? '')
      .filter((segment) => segment !== '.');
    const below = segments.filter((segment) => segment !== '..').join('/');

    return segments[0] === '..' && below !== '' ? [below, segments.join('/')] : [below];
  });
}

function resolveLiteral(path: string, literal: string, tree: TreeIndex): string[] {
  const form = PLUGIN_ROOT_FORMS.find((start) => literal.startsWith(start));

  if (form !== undefined) {
    const rest = literal.slice(form.length);

    return resolveCandidates([`${ HOOKS }/${ rest }`, rest], rest, tree);
  }

  if (literal.includes('${') || UNRESOLVED_STARTS.some((start) => literal.startsWith(start))) {
    return [];
  }

  const stripped = literal.startsWith('./') ? literal.replace(/^[./]+/u, '') : literal;
  const candidates = [
    normalizePath(joinPath(getDirectory(path), literal)),
    normalizePath(stripped),
    normalizePath(`${ HOOKS }/${ stripped }`),
  ];
  const linked = candidates.flatMap((candidate) => [...tree.links]
    .filter(([link]) => candidate === link || candidate.startsWith(`${ link }/`))
    .map(([link, target]) => normalizePath(`${ target }${ candidate.slice(link.length) }`)));

  return resolveCandidates([...candidates, ...linked], literal, tree);
}

function resolveCandidates(
  candidates: readonly string[],
  literal: string,
  tree: TreeIndex,
): string[] {
  const hits = candidates.filter((candidate) => tree.files.has(candidate));
  const isFolderNamed = literal.replace(/^\/+|\/+$/gu, '').includes('/');
  const members = isFolderNamed
    ? candidates
      .filter((candidate) => candidate.split('/').length - 1 >= MIN_FOLDER_SLASHES)
      .flatMap((candidate) => tree.folders.get(candidate) ?? [])
    : [];

  return [...hits, ...members];
}

function getClosest(path: string, targets: readonly string[]): string[] {
  const depths = targets
    .filter((target) => target !== path)
    .map((target) => ({ target, depth: getSharedDepth(path, target) }));
  const deepest = Math.max(0, ...depths.map(({ depth }) => depth)
    .filter((depth) => depth >= MIN_SHARED_FOLDERS));

  return deepest === 0 ? [] : depths
    .filter(({ depth }) => depth === deepest)
    .map(({ target }) => target);
}

function getSharedDepth(path: string, target: string): number {
  const left = path.split('/').slice(0, -1);
  const right = target.split('/').slice(0, -1);
  const differs = left.findIndex((folder, index) =>
    index < right.length && folder !== right[index]);

  return differs === -1 ? Math.min(left.length, right.length) : differs;
}
