import type { TextFile, TreeIndex } from '../find-hops.ts';
import { ROOT_NAMES, WORD } from '../find-hops.ts';
import { getDirectory, joinPath, normalizePath } from '../normalize-path.ts';
import { CODE_EXTENSIONS } from '../strip-comments.ts';
import { readArguments, readDefinition } from './read-arguments.ts';

// What a code file reads at run time beyond the names its text holds: the
// files under the folders it lists, starts a program on or builds paths
// under, and whether it lists the repository's root.
export interface Reads {
  paths: readonly string[];
  isUnknown: boolean;
}

// Where a path a file builds lies: a folder, the root among them, with the
// arguments built at run time after it, none or more; or nowhere the file
// tells, such as a temporary, a user's project or a constant another file
// defines.
type Place =
  | { kind: 'folder'; folder: string; built: readonly string[] }
  | { kind: 'outside' };

// A join segment: text the file holds, a constant whose text the file does
// not hold, or a value built at run time.
type Segment = { kind: 'text'; text: string } | { kind: 'constant' } | { kind: 'value' };

const LISTING_CALL = new RegExp(
  String.raw`(?<![${ WORD }$])(?:readdirSync|readdir|opendirSync|opendir|globSync|glob`
    + String.raw`|listFiles|listAllFiles|listModules)\(`,
  'gu',
);
const PROCESS_CALL = new RegExp(
  String.raw`(?<![${ WORD }$.])(?:spawnSync|spawn|execFileSync|execFile|execSync|exec|fork`
    + String.raw`|spawnWithInput|execWithInput)\(`,
  'gu',
);
const JOIN_CALL = new RegExp(String.raw`(?<![${ WORD }$])join\(`, 'gu');
const JOIN_OPENS: readonly string[] = ['join(', 'path.join(', 'posix.join('];
const ROOT_TEMPLATE = new RegExp(
  String.raw`\$\{\s*(?:${ ROOT_NAMES.join('|') })\s*\}/([${ WORD }./-]*?)/?\$\{`,
  'gu',
);
const QUOTED = /['"`]([^'"`\n]{1,300})['"`]/gu;
const QUOTED_ARGUMENT = /^(?:'([^']*)'|"([^"]*)"|`([^`$]*)`)$/u;
const TEMPLATE_ARGUMENT = /^`([^`]*)`$/u;
const SUBSTITUTION = /\$\{[^}]*\}/gu;
const IDENTIFIER = new RegExp(String.raw`^[A-Za-z_$][${ WORD }$]*$`, 'u');
// A constant by the repository's naming: a module-level string is in capitals.
const CONSTANT = /^[A-Z][A-Z0-9_]*$/u;
// A call that makes or names a temporary folder: a path built from it lies
// outside the repository.
const TEMPORARY = /(?:tmpdir|mkdtempSync|mkdtemp|makeTempDir|makeTempRepo)\(/u;
const REGEXP_SPECIALS = /[.*+?^${}()|[\]\\/]/gu;
// A test that names git's setting for its hooks folder has git run those of the
// repository.
const HOOKS_SETTING = 'core.hooksPath';
const GIT_HOOKS_FOLDER = 'hooks/git';
const TESTS_START = 'tests/';
const OWN_FOLDER = 'import.meta.dirname';
const ROOT_FOLDER = '.';
// Definitions read through one another up to this depth, so a cycle ends.
const MAX_DEPTH = 5;

// The reads of a file at run time; a file that is not code reads nothing.
// In a code file:
// - a listing (readdirSync, globSync, listFiles and the like) of a folder of
//   the tree reaches every file under it, and a listing of the root is
//   unknown; a listing of a value that is neither the root nor built from
//   it, such as a parameter, a fixture or a temporary, of a join from the
//   root whose first segment is a value built at run time, or of a join with
//   a constant the file does not define, reaches nothing;
// - a program started (spawnSync and the like) with a quoted folder of the
//   tree among its arguments reaches every file under that folder;
// - a join of segments naming a folder and then a value built at run time,
//   such as join(root, 'plugins', name, 'plugin.json'), reaches the files it
//   can name, and a `${ROOT}/folder/${name}` template every file under the
//   folder;
// - a test that names core.hooksPath reaches every file under hooks/git.
// Pure.
export function findReads(file: TextFile, tree: TreeIndex): Reads {
  if (!CODE_EXTENSIONS.some((extension) => file.path.endsWith(extension))) {
    return { paths: [], isUnknown: false };
  }

  const listed = findCalls(file.code, LISTING_CALL).map((args) => locate(file, args[0] ?? '', 0));
  const isUnknown = listed.some((place) =>
    place.kind === 'folder' && place.folder === ROOT_FOLDER);
  const paths = [
    ...listed.flatMap((place) => place.kind === 'folder' ? getPlaceFiles(file, place, tree) : []),
    ...findCalls(file.code, PROCESS_CALL).flatMap((args) => findFolderArguments(args, tree)),
    ...findCalls(file.code, JOIN_CALL).flatMap((args) => findBuiltPaths(file, args, tree)),
    ...[...file.code.matchAll(ROOT_TEMPLATE)]
      .flatMap((match) => getFiles(normalizePath(match[1] ?? ''), tree)),
    ...file.path.startsWith(TESTS_START) && file.code.includes(HOOKS_SETTING)
      ? getFiles(GIT_HOOKS_FOLDER, tree) : [],
  ];

  return { paths: [...new Set(paths)], isUnknown };
}

// The arguments of every call the pattern starts.
function findCalls(code: string, start: RegExp): string[][] {
  return [...code.matchAll(start)].flatMap((match) => {
    const args = readArguments(code, match.index + match[0].length - 1);

    return args === undefined ? [] : [args];
  });
}

// Where the path a listing's argument names lies; a name the file defines is
// read through its definition, a root constant is the root, and any other
// name lies nowhere the file tells.
function locate(file: TextFile, expression: string, depth: number): Place {
  const text = readSegment(file, expression, depth);
  const open = JOIN_OPENS.find((start) => expression.startsWith(start));

  if (TEMPORARY.test(expression)) {
    return { kind: 'outside' };
  }

  if (text.kind === 'text') {
    return { kind: 'folder', folder: normalizePath(text.text), built: [] };
  }

  if (open !== undefined) {
    const args = readArguments(expression, open.length - 1);

    return args === undefined ? { kind: 'outside' } : locateJoin(file, args, depth);
  }

  if (IDENTIFIER.test(expression)) {
    return locateName(file, expression, depth);
  }

  return { kind: 'outside' };
}

function locateName(file: TextFile, name: string, depth: number): Place {
  const definition = depth < MAX_DEPTH ? readDefinition(file.code, name) : undefined;

  if (ROOT_NAMES.includes(name)) {
    return { kind: 'folder', folder: ROOT_FOLDER, built: [] };
  }

  if (name === OWN_FOLDER) {
    return { kind: 'folder', folder: getDirectory(file.path), built: [] };
  }

  if (definition !== undefined) {
    return locate(file, definition, depth + 1);
  }

  return { kind: 'outside' };
}

// A join's folder from its base and the segments the file holds; a join with
// a constant the file does not define names nothing the file tells.
function locateJoin(file: TextFile, args: readonly string[], depth: number): Place {
  const [base = '', ...rest] = args;
  const start = getJoinStart(file, base, depth);
  const segments = rest.map((arg) => readSegment(file, arg, depth));
  const firstBuilt = segments.findIndex((segment) => segment.kind !== 'text');
  const count = firstBuilt === -1 ? segments.length : firstBuilt;
  const texts = segments.slice(0, count).map((segment) =>
    segment.kind === 'text' ? segment.text : '');

  if (start === undefined) {
    return { kind: 'outside' };
  }

  if (segments.some((segment) => segment.kind === 'constant')) {
    return { kind: 'outside' };
  }

  // A value built at run time right after the root names no folder of the
  // tree: such a join builds a path in a user's project or a temporary.
  if (count === 0 && segments.length > 0 && start === '') {
    return { kind: 'outside' };
  }

  const folder = normalizePath(joinPath(start, ...texts));

  return { kind: 'folder', folder, built: rest.slice(count) };
}

// The folder a join's base names, relative to the root; one rule for every
// join a file lists or reads. A root constant, a parameter, a name the file
// does not define and any other value count as the root, which reaches more
// and misses less; import.meta.dirname is the file's own folder; a
// temporary lies outside (undefined); a name the file defines is read
// through its definition.
function getJoinStart(file: TextFile, base: string, depth: number): string | undefined {
  if (TEMPORARY.test(base)) {
    return undefined;
  }

  const definition = IDENTIFIER.test(base) && depth < MAX_DEPTH && !ROOT_NAMES.includes(base)
    ? readDefinition(file.code, base)
    : undefined;
  const place = definition === undefined
    ? locateBase(file, base)
    : locate(file, definition, depth + 1);

  if (place.kind === 'outside') {
    return definition === undefined ? '' : undefined;
  }

  return place.built.length === 0 && place.folder !== ROOT_FOLDER ? place.folder : '';
}

function locateBase(file: TextFile, base: string): Place {
  return base === OWN_FOLDER
    ? { kind: 'folder', folder: getDirectory(file.path), built: [] }
    : { kind: 'outside' };
}

// A segment as the file holds it: a quoted string or a template without a
// substitution is its text; a constant is read through its definition, a
// string or a join of segments the file holds, and is a constant the file
// does not define when it has none; anything else is a value built at run
// time.
function readSegment(file: TextFile, arg: string, depth: number): Segment {
  const quoted = QUOTED_ARGUMENT.exec(arg);

  if (quoted !== null) {
    return { kind: 'text', text: quoted[1] ?? quoted[2] ?? quoted[3] ?? '' };
  }

  if (!CONSTANT.test(arg) || ROOT_NAMES.includes(arg)) {
    return { kind: 'value' };
  }

  const definition = depth < MAX_DEPTH ? readDefinition(file.code, arg) : undefined;
  const open = JOIN_OPENS.find((start) => definition?.startsWith(start) === true);
  const parts = open === undefined || definition === undefined
    ? undefined
    : readArguments(definition, open.length - 1)
      ?.map((part) => readSegment(file, part, depth + 1));
  const segment = definition === undefined ? undefined : readSegment(file, definition, depth + 1);
  const texts = parts?.flatMap((part) => part.kind === 'text' ? [part.text] : []) ?? [];

  if (segment?.kind === 'text') {
    return segment;
  }

  if (texts.length === (parts?.length ?? -1)) {
    return { kind: 'text', text: texts.join('/') };
  }

  return definition === undefined ? { kind: 'constant' } : { kind: 'value' };
}

function getPlaceFiles(
  file: TextFile,
  place: { folder: string; built: readonly string[] },
  tree: TreeIndex,
): readonly string[] {
  const files = getFiles(place.folder, tree);

  if (place.built.length === 0) {
    return files;
  }

  const pattern = toPattern(file, place.folder, place.built);

  return files.filter((member) => pattern.test(member));
}

// The folders a program is started on, as quoted arguments name them, with
// every file under each.
function findFolderArguments(args: readonly string[], tree: TreeIndex): string[] {
  return args.flatMap((arg) => [...arg.matchAll(QUOTED)])
    .flatMap((match) => getFiles(normalizePath(match[1] ?? ''), tree));
}

// The files a join of segments naming a folder and then a value built at run
// time can name.
function findBuiltPaths(file: TextFile, args: readonly string[], tree: TreeIndex): string[] {
  const place = locateJoin(file, args, 0);
  const hasSegments = args.length - 1 > (place.kind === 'folder' ? place.built.length : 0);

  if (place.kind !== 'folder' || place.built.length === 0 || !hasSegments) {
    return [];
  }

  return [...getPlaceFiles(file, place, tree)];
}

// The paths under folder the built arguments can name: a segment the file
// holds stands for itself, the literal parts of a template for themselves,
// and any other value for one or more characters; whatever lies under the
// named path counts too. A '..' could climb out, so it leaves the whole
// folder.
function toPattern(file: TextFile, folder: string, built: readonly string[]): RegExp {
  const parts = built.map((arg) => {
    const segment = readSegment(file, arg, 0);
    const template = TEMPLATE_ARGUMENT.exec(arg)?.[1];

    if (segment.kind === 'text') {
      return segment.text.split('/').includes('..') ? undefined : escapeRegExp(segment.text);
    }

    return template === undefined
      ? '.+'
      : template.split(SUBSTITUTION).map((piece) => escapeRegExp(piece)).join('.+');
  });

  if (parts.includes(undefined)) {
    return /^/u;
  }

  const prefix = folder === ROOT_FOLDER ? '' : `${ escapeRegExp(folder) }/`;

  return new RegExp(`^${ prefix }${ parts.join('/') }(?:/.*)?$`, 'u');
}

function escapeRegExp(text: string): string {
  return text.replace(REGEXP_SPECIALS, String.raw`\$&`);
}

// Every text file under a folder of the tree, none for a path it does not
// hold as a folder.
function getFiles(folder: string, tree: TreeIndex): readonly string[] {
  return tree.folders.get(folder.replace(/^(?:\.\/)+/u, '')) ?? [];
}
