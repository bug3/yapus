import { isAbsolute, relative, sep } from 'node:path';
import type {
  Layout, Piece, Root, Segment,
} from '../../repository/store-layout/get-layout-violations.ts';

const PREFIX = 'emitted';
const ANY = 'any';

// The pattern of each form of the vocabulary: a regular expression source
// matching one whole piece of a path segment.
export const FORM_PATTERNS: ReadonlyMap<string, string> = new Map([
  ['month', '[0-9]{4}-(?:0[1-9]|1[0-2])'],
  ['day-clock', '(?:0[1-9]|[12][0-9]|3[01])T(?:[01][0-9]|2[0-3])-[0-5][0-9]-[0-5][0-9]Z'],
  ['uuid', '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'],
  // hooks/shared/is-safe-id.ts
  ['safe-id', '[A-Za-z0-9-]{1,128}'],
  ['hex', '[0-9a-f]+'],
  // No underscore: an underscore splits the fields of a name, so a
  // `<topic>_<part>` name is never read as one topic.
  ['word', '[a-z0-9]+(?:-[a-z0-9]+)*'],
  ['number', '[0-9]+'],
  ['free', '[^/]+'],
  ['version', '[0-9]+\\.[0-9]+\\.[0-9]+'],
]);

// The absolute directory of each base a declared root starts from, such as
// `home` or `project`; the roots on a base left out are not judged.
export type BasePaths = Readonly<Partial<Record<string, string>>>;

// A listed tree: the bases of its roots and the absolute paths of its
// entries.
export interface Tree {
  readonly roots: BasePaths;
  readonly entries: readonly string[];
}

// A declared path, its segments from the base outward.
interface Path {
  readonly base: string;
  readonly segments: readonly RegExp[];
  // Per segment, the keys that sit in a name: in the collection's name, or in
  // a level beside other pieces; none in a root's segments.
  readonly keysInName: readonly (readonly string[])[];
}

interface Depth {
  // The levels are "any": the name lies at any depth below the root, whose
  // segments come first.
  readonly isAnyDepth: boolean;
  readonly isBelowAny: boolean;
}

type Pattern = Path & Depth;

interface WrittenShape extends Pattern {
  readonly collection: string;
  readonly isExempt: boolean;
  readonly isTransient: boolean;
}

interface LegacyPattern extends Pattern {
  readonly collection: string;
  readonly writers: readonly string[];
}

// How an entry stands to a pattern: it is the declared path, a descendant
// the pattern admits, or a directory above the declared path.
type Cover = 'exact' | 'below' | 'above';

interface Shapes {
  readonly bases: BasePaths;
  readonly roots: readonly Pattern[];
  readonly written: readonly WrittenShape[];
  readonly legacy: readonly LegacyPattern[];
}

// One line per judgment on the entries, absolute paths of a listed tree:
// a path under a declared root that matches no shape and is no directory
// above one; a path whose written shapes all hold a declared key in a name
// of a collection without exemptUntil; a path that matches only legacy
// shapes whose writers do not name the operation; a transient entry. Pure:
// it reads no file. Throws on a declared form with no pattern, a defect of
// FORM_PATTERNS.
export function judgeTree(layout: Layout, tree: Tree, operation: string): string[] {
  const shapes = getShapes(layout, tree.roots);

  return tree.entries.flatMap((entry) => judgeEntry(shapes, entry, operation));
}

// The ids of the collections an entry is or lies below, in declaration
// order; transient collections never.
export function findReached(layout: Layout, tree: Tree): string[] {
  const durable = getShapes(layout, tree.roots).written.filter((shape) => !shape.isTransient);
  const reached = new Set(tree.entries.flatMap((entry) => durable
    .filter((shape) => {
      const cover = getCover(shape, tree.roots, entry);

      return cover === 'exact' || cover === 'below';
    })
    .map(({ collection }) => collection)));

  return layout.collections.map(({ id }) => id).filter((id) => reached.has(id));
}

function judgeEntry(shapes: Shapes, entry: string, operation: string): string[] {
  const { bases } = shapes;
  const covering = (pattern: Pattern): Cover | undefined => getCover(pattern, bases, entry);
  const transient = shapes.written.filter((shape) => shape.isTransient);

  if (transient.some((shape) => covering(shape) === 'exact')) {
    return [`${ PREFIX }: ${ operation }: ${ entry } is transient and was left behind`];
  }

  // Below a transient entry, whose own line covers it. A transient shape
  // admits no directory above it, which falls to the other shapes.
  if (transient.some((shape) => covering(shape) === 'below')) {
    return [];
  }

  const written = shapes.written
    .filter((shape) => !shape.isTransient)
    .flatMap((shape) => {
      const cover = covering(shape);

      return cover === undefined ? [] : [{ shape, keys: getKeysInEntry(shape, bases, entry) }];
    });

  if (written.length > 0) {
    return written.some(({ shape, keys }) => shape.isExempt || keys.length === 0)
      ? []
      : [...new Set(written.flatMap(({ keys }) => keys))].map((key) =>
        `${ PREFIX }: ${ operation }: ${ entry } holds the declared key ${ key } in its name`);
  }

  const legacy = shapes.legacy.filter((pattern) => covering(pattern) !== undefined);
  const [first] = legacy;

  if (first !== undefined) {
    return legacy.some(({ writers }) => writers.includes(operation))
      ? []
      : [
        `${ PREFIX }: ${ operation }: ${ entry } matches a legacy shape of ${ first.collection } `
        + `whose writers do not name ${ operation }`,
      ];
  }

  return shapes.roots.some((root) => covering(root) === 'below')
    ? [`${ PREFIX }: ${ operation }: ${ entry } matches no declared shape`]
    : [];
}

// The declared roots, written shapes and legacy shapes on the given bases.
function getShapes(layout: Layout, roots: BasePaths): Shapes {
  const onBase = <T extends Depth>(path: Path | undefined, shape: T): (Path & T)[] =>
    path !== undefined && roots[path.base] !== undefined ? [{ ...path, ...shape }] : [];

  return {
    bases: roots,
    roots: layout.roots.flatMap((root) =>
      onBase(toPath(layout, root.id, []), { isAnyDepth: false, isBelowAny: true })),
    written: layout.collections.flatMap((collection) => {
      const { levels, name, below, exemptUntil, isTransient } = collection;
      const isAnyDepth = levels === ANY;

      return onBase(toPath(layout, collection.root, [...(isAnyDepth ? [] : levels), name]), {
        isAnyDepth,
        isBelowAny: below === ANY,
        collection: collection.id,
        isExempt: exemptUntil !== undefined,
        isTransient,
      });
    }),
    legacy: layout.legacy.flatMap((shape) =>
      onBase(toPath(layout, shape.root, [...shape.levels, shape.name]), {
        isAnyDepth: false,
        isBelowAny: false,
        collection: shape.collection,
        writers: shape.writers,
      })),
  };
}

// The path of the root's chain of segments followed by the segments
// given, of which the last is a name; undefined when the root is not
// declared.
function toPath(layout: Layout, rootId: string, segments: readonly Segment[]): Path | undefined {
  const chain = getRootChain(layout, rootId);
  const [top] = chain;

  if (top === undefined || !('base' in top)) {
    return undefined;
  }

  const rootSegments = chain.flatMap((root) => root.segments);
  const last = segments.length - 1;

  return {
    base: top.base,
    segments: [...rootSegments, ...segments].map(toRegExp),
    keysInName: [
      ...rootSegments.map(() => []),
      ...segments.map((segment, index) =>
        index === last || segment.length > 1 ? getKeys(segment) : []),
    ],
  };
}

// The root and its parents, the one on a base first.
function getRootChain(layout: Layout, rootId: string): Root[] {
  const root = layout.roots.find(({ id }) => id === rootId);

  if (root === undefined) {
    return [];
  }

  return [...('parent' in root ? getRootChain(layout, root.parent) : []), root];
}

function getKeys(segment: Segment): string[] {
  return segment.flatMap((piece) =>
    piece.kind === 'key' || piece.kind === 'fixed-key' ? [piece.key] : []);
}

function toRegExp(segment: Segment): RegExp {
  return new RegExp(`^${ segment.map(toSource).join('') }$`, 'u');
}

// A key with a fixed value matches that value alone.
function toSource(piece: Piece): string {
  switch (piece.kind) {
    case 'literal':
      return RegExp.escape(piece.text);

    case 'fixed-key':
      return RegExp.escape(piece.value);

    case 'key':
    case 'identity':
    case 'harness':
      return `(?:${ getFormPattern(piece.form) })`;
  }
}

function getFormPattern(form: string): string {
  const pattern = FORM_PATTERNS.get(form);

  if (pattern === undefined) {
    throw new Error(`${ PREFIX }: the form ${ form } has no pattern; add it to FORM_PATTERNS`);
  }

  return pattern;
}

// The keys that sit in a name among the segments of the pattern the entry
// holds.
function getKeysInEntry(pattern: Pattern, roots: BasePaths, entry: string): string[] {
  const length = getParts(pattern, roots, entry)?.length ?? 0;

  return pattern.keysInName.slice(0, length).flat();
}

function getCover(pattern: Pattern, roots: BasePaths, entry: string): Cover | undefined {
  const parts = getParts(pattern, roots, entry);

  if (parts === undefined) {
    return undefined;
  }

  return pattern.isAnyDepth ? getAnyDepthCover(pattern, parts) : getFixedCover(pattern, parts);
}

// The entry's segments below the pattern's base, or undefined when the entry
// lies outside it.
function getParts(pattern: Pattern, roots: BasePaths, entry: string): string[] | undefined {
  const base = roots[pattern.base];
  const path = base === undefined ? '' : relative(base, entry);

  return path === '' || isAbsolute(path) || path.split(sep)[0] === '..'
    ? undefined
    : path.split(sep);
}

function getFixedCover(pattern: Pattern, parts: readonly string[]): Cover | undefined {
  const { segments, isBelowAny } = pattern;
  const isMatched = parts.slice(0, segments.length)
    .every((part, index) => segments[index]?.test(part) === true);

  if (!isMatched) {
    return undefined;
  }

  if (parts.length === segments.length) {
    return 'exact';
  }

  if (parts.length < segments.length) {
    return 'above';
  }

  return isBelowAny ? 'below' : undefined;
}

// A pattern of levels "any" has no directory above it: every directory
// below its root would be one.
function getAnyDepthCover(pattern: Pattern, parts: readonly string[]): Cover | undefined {
  const rootSegments = pattern.segments.slice(0, -1);
  const name = pattern.segments.at(-1);
  const isUnderRoot = parts.length > rootSegments.length
    && rootSegments.every((segment, index) => segment.test(parts[index] ?? ''));

  if (name === undefined || !isUnderRoot) {
    return undefined;
  }

  if (name.test(parts.at(-1) ?? '')) {
    return 'exact';
  }

  const isBelowName = parts.slice(rootSegments.length, -1).some((part) => name.test(part));

  return isBelowName && pattern.isBelowAny ? 'below' : undefined;
}
