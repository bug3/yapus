import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { extname, join } from 'node:path';
import ts from 'typescript';
import { isRecord } from '../../../hooks/shared/is-record.ts';
import { listAllFiles } from '../../helpers/list-files.ts';
import { readUtf8 } from '../../helpers/read-utf8.ts';
import { getGitEnv } from '../../helpers/run-git.ts';
import { VOCABULARY_FILE, readLayout } from './read-layout.ts';

const PREFIX = 'store-layout';
const LIST_NAME = 'allowed-spellings.json';

export const LIST_FILE = `tests/repository/store-layout/${ LIST_NAME }`;

const LAYOUT_PATH = 'hooks/shared/store/layout';
const CODE_DIRECTORY = 'hooks/';
const TEXT_DIRECTORIES: readonly string[] = ['hooks/', 'plugins/'];
const CODE_EXTENSION = '.ts';
const TEXT_EXTENSIONS: readonly string[] = ['.sh', '.json', '.js', '.mjs'];
const REASONS: readonly string[] = ['path', 'regex', 'text', 'template', 'other-file'];
const ENTRY_FIELDS: readonly string[] = ['file', 'root', 'count', 'reason', 'part', 'stays'];
// The part of a spelling that stays by design, which says why in `stays`.
const STAYING_PART = 'none';
const HEAD = 'HEAD';
const MAIN_BRANCH = 'main';
const PREVIOUS_COMMIT = 'HEAD~1';
const MISSING_BASE_HINT = 'fetch the full history or set YAPUS_VERSIONS_BASE';
// A letter, digit, `_`, `-` or `.` beside a root name makes it part of
// another name, such as `.claude-plugin`, `.yapus-` or `code.claude.com`.
const NAME_CHARACTER = /[\p{L}\p{N}_.-]/u;
// A regex literal writes `/` as `\/`, as in `/\.config\/yapus/`.
const ESCAPED_SLASH = '\\/';
const TIMEOUT_MS = 10000;

// One file's count of one root name.
interface Spelling {
  readonly file: string;
  readonly root: string;
  readonly count: number;
}

interface Base {
  readonly commit: string;
  readonly spellings: readonly Spelling[];
}

// A base found, a base that is not a commit, or none in a repository whose
// HEAD holds no commit yet.
type BaseCommit =
  | { readonly kind: 'found'; readonly commit: string }
  | { readonly kind: 'missing'; readonly name: string }
  | { readonly kind: 'none' };

// Each root name of the vocabulary's rootNames whose count in a file differs
// from the count allowed-spellings.json lists for that file and root name, an
// unlisted pair counting 0, and each listed count above the same pair's count
// in the list at the base, when the list exists there. A root name counts in
// a .ts file under hooks/ inside string, template and regex literals, so a
// comment does not count, and anywhere in a .sh, .json, .js or .mjs file under
// hooks/ or plugins/; no file under the layout's folder is read. The base is
// givenBase, else the merge base of HEAD and main, else HEAD~1 when that merge
// base is HEAD, as the versions check takes it, and a base that is not a
// commit is the problem it names; only a HEAD with no commit leaves the list
// with no base copy. Reads the repository at root and writes nothing.
export function findRootSpellings(root: string, givenBase: string | undefined): string[] {
  const violations: string[] = [];
  const { vocabulary } = readLayout(join(root, LAYOUT_PATH));
  const rootNames = readNames(vocabulary, 'rootNames', violations);
  const parts = isRecord(vocabulary) && Array.isArray(vocabulary.parts) ? vocabulary.parts : [];
  const listed = readList(parseJson(readUtf8OrNothing(join(root, LIST_FILE))), {
    rootNames, parts, violations,
  });
  const found = listAllFiles(root).flatMap((file) => countSpellings(root, file, rootNames));
  const baseCommit = findBaseCommit(root, givenBase);
  const base = baseCommit.kind === 'found' ? readBase(root, baseCommit.commit) : undefined;

  return [
    ...violations,
    ...compareCounts(found, listed),
    ...(baseCommit.kind === 'missing'
      ? [`${ PREFIX }: the base ${ baseCommit.name } is not a commit in this `
        + `repository; ${ MISSING_BASE_HINT }`]
      : []),
    ...(base === undefined ? [] : compareWithBase(listed, base)),
  ];
}

// The count of each root name in one file of the repository, by the file's
// place and type; a root name that does not occur gives no spelling.
function countSpellings(
  root: string,
  file: string,
  rootNames: readonly string[],
): Spelling[] {
  const path = join(root, file);
  // A link spells nothing of its own; the file it leads to is counted.
  const kind = lstatSync(path).isSymbolicLink() ? undefined : getFileKind(file);
  const text = kind === undefined ? undefined : readUtf8OrNothing(path);

  if (kind === undefined || text === undefined) {
    return [];
  }

  const texts = kind === 'code' ? readLiterals(file, text) : [text];

  return rootNames
    .map((rootName) => ({
      file,
      root: rootName,
      count: texts.reduce((sum, spelled) => sum + countName(spelled, rootName), 0),
    }))
    .filter(({ count }) => count > 0);
}

function getFileKind(file: string): 'code' | 'text' | undefined {
  const extension = extname(file);

  if (file.startsWith(`${ LAYOUT_PATH }/`)) {
    return undefined;
  }

  if (extension === CODE_EXTENSION && file.startsWith(CODE_DIRECTORY)) {
    return 'code';
  }

  const isText = TEXT_EXTENSIONS.includes(extension)
    && TEXT_DIRECTORIES.some((directory) => file.startsWith(directory));

  return isText ? 'text' : undefined;
}

// The text of every string, template and regex literal in a TypeScript file.
function readLiterals(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false);
  const literals: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isRegularExpressionLiteral(node)) {
      literals.push(node.text.replaceAll(ESCAPED_SLASH, '/'));
    } else if (ts.isStringLiteral(node) || ts.isTemplateLiteralToken(node)) {
      literals.push(node.text);
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return literals;
}

function countName(text: string, rootName: string): number {
  let count = 0;
  let index = text.indexOf(rootName);

  while (index !== -1) {
    const before = text.charAt(index - 1);
    const after = text.charAt(index + rootName.length);

    if (!NAME_CHARACTER.test(before) && !NAME_CHARACTER.test(after)) {
      count += 1;
    }

    index = text.indexOf(rootName, index + 1);
  }

  return count;
}

function compareCounts(found: readonly Spelling[], listed: readonly Spelling[]): string[] {
  const pairs = new Map([...found, ...listed].map((spelling) => [toKey(spelling), spelling]));

  return [...pairs.keys()].sort().flatMap((key) => {
    const { file, root: rootName } = pairs.get(key) ?? { file: '', root: '' };
    const foundCount = findCount(found, key);
    const listedCount = findCount(listed, key);

    return foundCount === listedCount
      ? []
      : [`${ PREFIX }: ${ file }: ${ rootName } is found ${ String(foundCount) } times and `
        + `listed ${ String(listedCount) } times; update ${ LIST_NAME }`];
  });
}

function compareWithBase(listed: readonly Spelling[], base: Base): string[] {
  return listed.flatMap((spelling) => {
    const baseCount = findCount(base.spellings, toKey(spelling));

    return spelling.count > baseCount
      ? [`${ PREFIX }: ${ spelling.file }: ${ spelling.root } is listed `
        + `${ String(spelling.count) } times, more than ${ String(baseCount) } at `
        + `${ base.commit }; the list only shrinks`]
      : [];
  });
}

function toKey({ file, root }: Spelling): string {
  return JSON.stringify([file, root]);
}

function findCount(spellings: readonly Spelling[], key: string): number {
  return spellings.find((spelling) => toKey(spelling) === key)?.count ?? 0;
}

interface ListContext {
  readonly rootNames: readonly string[];
  readonly parts: readonly unknown[];
  readonly violations: string[];
}

// The entries of the list in the form { file, root, count, reason, part },
// part a part of the vocabulary or none, with `stays` saying why exactly when
// part is none; an entry outside it, or a second entry of one pair, is
// reported and left out.
function readList(value: unknown, context: ListContext): Spelling[] {
  if (!Array.isArray(value)) {
    context.violations.push(formatRejection(LIST_NAME, '(file)', value));

    return [];
  }

  return value.flatMap((entry: unknown, index) => {
    const field = `[${ String(index) }]`;
    const spelling = readEntry(entry, field, context);
    const isRepeated = spelling !== undefined
      && value.slice(0, index).some((earlier: unknown) => isSamePair(earlier, spelling));

    if (isRepeated) {
      context.violations.push(formatRejection(LIST_NAME, field, entry));
    }

    return spelling === undefined || isRepeated ? [] : [spelling];
  });
}

function readEntry(entry: unknown, field: string, context: ListContext): Spelling | undefined {
  if (!isRecord(entry)) {
    context.violations.push(formatRejection(LIST_NAME, field, entry));

    return undefined;
  }

  const { file, root, count, reason, part, stays } = entry;
  const isStaying = part === STAYING_PART;
  const hasStays = typeof stays === 'string' && stays.trim() !== '';
  const wrongFields = [
    ...Object.keys(entry).filter((name) => !ENTRY_FIELDS.includes(name)),
    ...(typeof file === 'string' && file !== '' ? [] : ['file']),
    ...(typeof root === 'string' && context.rootNames.includes(root) ? [] : ['root']),
    ...(Number.isInteger(count) && Number(count) > 0 ? [] : ['count']),
    ...(typeof reason === 'string' && REASONS.includes(reason) ? [] : ['reason']),
    ...(isStaying || context.parts.includes(part) ? [] : ['part']),
    ...(isStaying === hasStays && (isStaying || stays === undefined) ? [] : ['stays']),
  ];

  context.violations.push(...wrongFields.map((name) =>
    formatRejection(LIST_NAME, `${ field }.${ name }`, entry[name])));

  return wrongFields.length === 0
    ? { file: String(file), root: String(root), count: Number(count) }
    : undefined;
}

function isSamePair(entry: unknown, spelling: Spelling): boolean {
  return isRecord(entry) && entry.file === spelling.file && entry.root === spelling.root;
}

function readNames(vocabulary: unknown, field: string, violations: string[]): string[] {
  const names = isRecord(vocabulary) ? vocabulary[field] : undefined;

  if (Array.isArray(names) && names.every((name) => typeof name === 'string' && name !== '')) {
    return names.map(String);
  }

  violations.push(formatRejection(VOCABULARY_FILE, field, names));

  return [];
}

// The line of check a's format judgment, for a value outside the plan's form.
function formatRejection(file: string, field: string, value: unknown): string {
  const shown = value === undefined ? 'nothing' : JSON.stringify(value);

  return `${ PREFIX }: ${ file }: ${ field }: ${ shown } is not allowed here; `
    + "write the form of the plan's D2";
}

// The counts the list holds at the base commit, its entries outside the form
// left out, or undefined when the list is absent there.
function readBase(root: string, commit: string): Base | undefined {
  const text = runGit(root, ['show', `${ commit }:${ LIST_FILE }`]);

  if (text === undefined) {
    return undefined;
  }

  const entries: unknown = parseJson(text);
  const spellings = Array.isArray(entries)
    ? entries.flatMap((entry: unknown) => isRecord(entry) && typeof entry.file === 'string'
      && typeof entry.root === 'string' && typeof entry.count === 'number'
      ? [{ file: entry.file, root: entry.root, count: entry.count }]
      : [])
    : [];

  return { commit, spellings };
}

function findBaseCommit(root: string, givenBase: string | undefined): BaseCommit {
  if (givenBase !== undefined && givenBase !== '') {
    const commit = findCommit(root, givenBase);

    return commit === undefined ? { kind: 'missing', name: givenBase } : { kind: 'found', commit };
  }

  const head = findCommit(root, HEAD);

  if (head === undefined) {
    return { kind: 'none' };
  }

  const mergeBase = runGit(root, ['merge-base', HEAD, MAIN_BRANCH]);

  if (mergeBase === undefined) {
    return { kind: 'missing', name: `merge-base of ${ HEAD } and ${ MAIN_BRANCH }` };
  }

  if (mergeBase !== head) {
    return { kind: 'found', commit: mergeBase };
  }

  const previous = findCommit(root, PREVIOUS_COMMIT);

  return previous === undefined
    ? { kind: 'missing', name: PREVIOUS_COMMIT }
    : { kind: 'found', commit: previous };
}

function findCommit(root: string, revision: string): string | undefined {
  return runGit(root, ['rev-parse', '--verify', '--quiet', `${ revision }^{commit}`]);
}

// The trimmed stdout of git, or undefined when git exits with a failure, as it
// does for a revision that names no commit or a path absent at a commit.
function runGit(root: string, args: readonly string[]): string | undefined {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      env: getGitEnv(process.env),
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: TIMEOUT_MS,
    }).trim();
  } catch (error) {
    if (isRecord(error) && typeof error.status === 'number') {
      return undefined;
    }

    throw error;
  }
}

function readUtf8OrNothing(path: string): string | undefined {
  try {
    return readUtf8(path);
  } catch {
    return undefined;
  }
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
