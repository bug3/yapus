import type { TextFile, TreeIndex } from './find-hops.ts';
import { findHops } from './find-hops.ts';
import { isUnknownReach } from './is-unknown-reach.ts';
import { getBaseName, getDirectory, joinPath, normalizePath } from './normalize-path.ts';
import type { Reads } from './run-time/find-reads.ts';
import { findReads } from './run-time/find-reads.ts';
import { CODE_EXTENSIONS, stripComments } from './strip-comments.ts';

// A file of the tree as its reader finds it: UTF-8 text, a symbolic link
// with the path it holds, or anything else (bytes that are not UTF-8 text, a
// file missing on disk).
export type TreeFile =
  | { kind: 'text'; text: string }
  | { kind: 'link'; target: string }
  | { kind: 'other' };

export type FileKind = TreeFile['kind'];

// Every test file, sorted; every path of the tree with its kind; every file
// some test reaches with the test files that reach it; and the test files of
// unknown reach, sorted.
export interface Reach {
  tests: readonly string[];
  kinds: ReadonlyMap<string, FileKind>;
  reachers: ReadonlyMap<string, ReadonlySet<string>>;
  unknown: readonly string[];
}

const TESTS = 'tests/';
const TEST_SUFFIX = '.test.ts';
const PLUGINS = 'plugins/';
// A copy of a plugin follows its links but runtime, which links all of
// hooks/: the plugin's programs are reached through the hook names its files
// hold.
const RUNTIME_TARGET = 'hooks';
// Files whose hops a test follows besides code: a hooks.json or a SKILL.md
// names the programs it starts. Prose and data elsewhere name files they do
// not run.
const EXPANDING_ROOTS: readonly string[] = ['hooks/', 'plugins/', 'tests/'];

const NO_READS: Reads = { paths: [], isUnknown: false };
// The tests that check the repository as a whole, whatever form their
// listing takes, such as rules-links.test.ts listing standards/ through a
// parameter or file-names.test.ts running a script on git ls-files.
const WHOLE_REPOSITORY_TESTS = 'tests/repository/';

// A test file, as npm test runs them: a .test.ts file under tests/.
export function isTestFile(path: string): boolean {
  return path.startsWith(TESTS) && path.endsWith(TEST_SUFFIX);
}

// The reverse graph of the tree: from each test file, breadth first, the
// files it reaches through findHops and findReads, never entering another
// test file. A test is of unknown reach, and always runs, when it lies under
// tests/repository/; when its file and helpers together, or any one code
// file on its way, name the root and list the repository or read its git
// tree; or when a code file on its way lists the root. A listing of a
// parameter, a fixture or a temporary adds nothing.
// Limit: two forms of reading the tree are not seen, a program on a test's
// way that is not code (a shell script running git ls-files) and a listing
// through a constant another file defines; a test outside tests/repository/
// that reaches the tree only that way is not selected for it.
// paths lists the tree's files, tracked or not; read gives a path's file
// and is called once for each path. Pure but for read; throws only on a
// defect.
export function readReach(paths: readonly string[], read: (path: string) => TreeFile): Reach {
  const sorted = [...new Set(paths)].sort();
  const files = new Map(sorted.map((path) => [path, read(path)]));
  const texts = new Map([...files].flatMap(([path, file]) =>
    file.kind === 'text' ? [[path, file.text] as const] : []));
  const tree = indexTree(files, texts);
  const tests = sorted.filter((path) => isTestFile(path));
  const textFiles = new Map<string, TextFile>();
  const hops = new Map<string, readonly string[]>();
  const reads = new Map<string, Reads>();

  function getTextFile(path: string): TextFile | undefined {
    const text = texts.get(path);

    if (text === undefined) {
      return undefined;
    }

    const known = textFiles.get(path) ?? { path, text, code: stripComments(path, text) };

    textFiles.set(path, known);

    return known;
  }

  function judgeReads(file: TextFile): Reads {
    const found = findReads(file, tree);
    const isCode = CODE_EXTENSIONS.some((extension) => file.path.endsWith(extension));

    return { ...found, isUnknown: found.isUnknown || isCode && isUnknownReach([file]) };
  }

  function getReads(path: string): Reads {
    const file = getTextFile(path);
    const known = reads.get(path) ?? (file === undefined ? NO_READS : judgeReads(file));

    reads.set(path, known);

    return known;
  }

  function getHops(path: string): readonly string[] {
    const file = getTextFile(path);
    const known = hops.get(path)
      ?? (file === undefined ? [] : [...findHops(file, tree), ...getReads(path).paths]);

    hops.set(path, known);

    return known;
  }

  const walks = new Map(tests.map((test) => [test, walk(test, getHops)]));
  const unknown = tests.filter((test) => {
    if (test.startsWith(WHOLE_REPOSITORY_TESTS)) {
      return true;
    }

    const walked = [...walks.get(test) ?? []];
    const side = walked
      .filter((path) => path.startsWith(TESTS) && (path === test || !isTestFile(path)))
      .map(getTextFile)
      .filter((file) => file !== undefined);

    return isUnknownReach(side) || walked.some((path) => getReads(path).isUnknown);
  });

  return {
    tests,
    kinds: new Map([...files].map(([path, file]) => [path, file.kind])),
    reachers: getReachers(walks),
    unknown,
  };
}

function indexTree(
  files: ReadonlyMap<string, TreeFile>,
  texts: ReadonlyMap<string, string>,
): TreeIndex {
  const textPaths = [...texts.keys()];
  const links = new Map([...files].flatMap(([path, file]) => file.kind === 'link'
    ? [[path, normalizePath(joinPath(getDirectory(path), file.target))] as const]
    : []));
  const plugins = new Set([...files.keys()]
    .filter((path) => path.startsWith(PLUGINS) && path.split('/').length > 2)
    .map((path) => path.split('/')[1] ?? ''));
  const pluginFiles = new Map([...plugins].map((plugin) => {
    const folder = `${ PLUGINS }${ plugin }/`;
    const linked = [...links]
      .filter(([link, target]) => link.startsWith(folder) && target !== RUNTIME_TARGET)
      .flatMap(([, target]) => textPaths.filter((path) => path.startsWith(`${ target }/`)));

    const own = textPaths.filter((path) => path.startsWith(folder));

    return [plugin, [...new Set([...own, ...linked])]];
  }));

  return {
    files: new Set(textPaths),
    folders: groupBy(textPaths.flatMap((path) => getFolders(path)
      .map((folder) => ({ key: folder, path })))),
    baseNames: groupBy(textPaths.map((path) => ({ key: getBaseName(path), path }))),
    links,
    pluginFiles,
  };
}

// Every folder a path lies in, outermost first.
function getFolders(path: string): string[] {
  const parts = path.split('/');

  return parts.slice(0, -1).reduce<string[]>((folders, part) =>
    [...folders, [folders.at(-1), part].filter((piece) => piece !== undefined).join('/')], []);
}

function groupBy(
  pairs: readonly { key: string; path: string }[],
): ReadonlyMap<string, readonly string[]> {
  const grouped = Map.groupBy(pairs, ({ key }) => key);

  return new Map([...grouped].map(([key, members]) => [key, members.map(({ path }) => path)]));
}

function walk(test: string, getHops: (path: string) => readonly string[]): ReadonlySet<string> {
  const reached = new Set([test]);
  const queue = [test];

  // The queue grows while it is read, which a for-of loop over an array
  // follows.
  for (const path of queue) {
    if (!expands(path, test)) {
      continue;
    }

    const next = [...new Set(getHops(path))].filter((target) =>
      !reached.has(target) && !isTestFile(target));

    next.forEach((target) => reached.add(target));
    queue.push(...next);
  }

  return reached;
}

// A file whose hops a test follows: the test itself, code, and the files
// under hooks/, plugins/ and tests/; never another test file.
function expands(path: string, test: string): boolean {
  if (path === test) {
    return true;
  }

  if (isTestFile(path)) {
    return false;
  }

  return CODE_EXTENSIONS.some((extension) => path.endsWith(extension))
    || EXPANDING_ROOTS.some((root) => path.startsWith(root));
}

function getReachers(
  walks: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, ReadonlySet<string>> {
  const reachers = new Map<string, Set<string>>();

  for (const [test, reached] of walks) {
    for (const path of reached) {
      if (path !== test) {
        reachers.set(path, (reachers.get(path) ?? new Set()).add(test));
      }
    }
  }

  return reachers;
}
