import { isRecord } from '../../../hooks/shared/is-record.ts';
import {
  LEGACY_FILE, type LayoutFiles, PLACE_FILES, type PlaceName, VOCABULARY_FILE,
} from './read-layout.ts';

const PREFIX = 'store-layout';
const FILE_FIELD = '(file)';
const ANY = 'any';
const PROJECT_STORE = 'project-store';
const KEY_IN_NAME = 'key-in-name';
const TOP_NAME_SHARED = 'top-name-shared';
const MISSING_LEVEL = 'missing-level';
const PLACE_NAMES: readonly PlaceName[] = ['machine', 'project', 'planFolder'];
const BASES: readonly string[] = ['home', 'claude-config', 'codex-home', 'project'];
const WRITERS: readonly string[] = ['code', 'agent', 'harness'];
const PLACE_FIELDS: readonly string[] = ['roots', 'collections'];
const ROOT_FIELDS: readonly string[] = ['id', 'base', 'parent', 'segments'];
const COLLECTION_FIELDS: readonly string[] = [
  'id', 'root', 'keys', 'levels', 'name', 'identity', 'writer',
  'below', 'transient', 'exemptUntil', 'breaches',
];
const LEGACY_FIELDS: readonly string[] = ['collection', 'root', 'levels', 'name', 'writers'];
const BREACH_FIELDS: readonly string[] = ['kind', 'key'];
// A key, an identity, an id or a word of the vocabulary: lowercase words
// joined by hyphens.
const NAME_FORM = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

export type Piece =
  | { readonly kind: 'literal'; readonly text: string }
  | { readonly kind: 'key'; readonly key: string; readonly form: string }
  | { readonly kind: 'fixed-key'; readonly key: string; readonly value: string }
  | { readonly kind: 'identity'; readonly identity: string; readonly form: string }
  | { readonly kind: 'harness'; readonly form: string };

export type Segment = readonly Piece[];

export type Root = {
  readonly id: string;
  readonly place: PlaceName;
  readonly segments: readonly Segment[];
} & ({ readonly base: string } | { readonly parent: string });

export interface Breach {
  readonly kind: string;
  readonly key: string | undefined;
}

export interface Collection {
  readonly id: string;
  readonly place: PlaceName;
  readonly root: string;
  readonly keys: readonly string[];
  readonly levels: readonly Segment[] | typeof ANY;
  readonly name: Segment;
  readonly identity: readonly string[];
  readonly writer: string;
  readonly below: typeof ANY | undefined;
  readonly isTransient: boolean;
  readonly exemptUntil: string | undefined;
  readonly breaches: readonly Breach[];
}

export interface LegacyShape {
  readonly collection: string;
  readonly root: string;
  readonly levels: readonly Segment[];
  readonly name: Segment;
  readonly writers: readonly string[];
}

export interface Vocabulary {
  readonly forms: readonly string[];
  readonly breaches: readonly string[];
  readonly parts: readonly string[];
}

export interface Layout {
  readonly vocabulary: Vocabulary;
  readonly roots: readonly Root[];
  readonly collections: readonly Collection[];
  readonly legacy: readonly LegacyShape[];
}

// The declarations typed, each element that breaks the format left out, and
// one line per breach of the format (judgment a1).
export interface ParsedLayout {
  readonly layout: Layout;
  readonly violations: readonly string[];
}

// The facts of one collection that its breaches are judged against.
interface Facts {
  readonly keysInName: ReadonlySet<string>;
  readonly levelKeys: ReadonlySet<string>;
  readonly sharesTopName: boolean;
}

interface BreachJudge {
  readonly hasKey: boolean;
  readonly holds: (facts: Facts, key: string | undefined) => boolean;
}

// One judge per breach kind of the vocabulary: whether a listed breach still
// holds. Check a fails when the vocabulary's kinds and these differ.
const BREACH_JUDGES = new Map<string, BreachJudge>([
  [KEY_IN_NAME, { hasKey: true, holds: (facts, key) => facts.keysInName.has(key ?? '') }],
  [TOP_NAME_SHARED, { hasKey: false, holds: (facts) => facts.sharesTopName }],
  [MISSING_LEVEL, { hasKey: true, holds: (facts, key) => !facts.levelKeys.has(key ?? '') }],
]);

// The file a format breach is reported in, and the list it is reported to.
interface Context {
  readonly file: string;
  readonly vocabulary: Vocabulary;
  readonly violations: string[];
}

// The field of a file a value is read from.
interface At {
  readonly field: string;
  readonly context: Context;
}

interface Located<T> {
  readonly value: T;
  readonly at: At;
}

// Every breach of the store layout rule the declarations hold, one line
// each: the format of the plan's D2 (a1), a key in a name (a2), the identity
// list (a3), a machine store top name shared with the project store (a4), a
// stale missing level (a5), breaches without exemptUntil or the reverse (a6)
// and a legacy shape naming no collection (a7). A breach listed with
// exemptUntil is judged only for being stale.
export function getLayoutViolations(files: LayoutFiles): string[] {
  const { layout, violations } = parseLayout(files);

  return [...violations, ...judgeLayout(layout)];
}

// The declarations of the files, typed, with every breach of their format.
export function parseLayout(files: LayoutFiles): ParsedLayout {
  const violations: string[] = [];
  const vocabulary = readVocabulary(files.vocabulary, violations);
  const places = PLACE_NAMES.map((place) => {
    const at = { field: '', context: { file: PLACE_FILES[place], vocabulary, violations } };

    return { place, at, fields: readPlaceFields(files.places[place], at) };
  });
  const roots = checkRoots(places.flatMap(({ place, at, fields }) =>
    readRoots(fields.roots, place, at)));
  const rootIds = new Set(roots.map((root) => root.id));
  const collections = checkCollections(
    places.flatMap(({ place, at, fields }) => readCollections(fields.collections, place, at)),
    rootIds,
  );
  const legacy = readLegacy(files.legacy, rootIds, {
    field: '', context: { file: LEGACY_FILE, vocabulary, violations },
  });

  return { layout: { vocabulary, roots, collections, legacy }, violations };
}

function readVocabulary(value: unknown, violations: string[]): Vocabulary {
  const empty: Vocabulary = { forms: [], breaches: [], parts: [] };
  const at = { field: '', context: { file: VOCABULARY_FILE, vocabulary: empty, violations } };

  if (!isRecord(value)) {
    reject(at, value);

    return empty;
  }

  const vocabulary = {
    forms: readNames(value.forms, child(at, 'forms')),
    breaches: readNames(value.breaches, child(at, 'breaches')),
    parts: readNames(value.parts, child(at, 'parts')),
  };
  const judged = [...BREACH_JUDGES.keys()].sort();

  if (JSON.stringify([...vocabulary.breaches].sort()) !== JSON.stringify(judged)) {
    reject(child(at, 'breaches'), vocabulary.breaches);
  }

  return vocabulary;
}

function readPlaceFields(
  value: unknown,
  at: At,
): { readonly roots: readonly unknown[]; readonly collections: readonly unknown[] } {
  if (!isRecord(value)) {
    reject(at, value);

    return { roots: [], collections: [] };
  }

  checkFields(value, PLACE_FIELDS, at);

  return {
    roots: readArray(value.roots, child(at, 'roots')),
    collections: readArray(value.collections, child(at, 'collections')),
  };
}

function readRoots(values: readonly unknown[], place: PlaceName, at: At): Located<Root>[] {
  return values.flatMap((value, index) => {
    const rootAt = item(child(at, 'roots'), index);
    const root = readRoot(value, place, rootAt);

    return root === undefined ? [] : [{ value: root, at: rootAt }];
  });
}

function readRoot(value: unknown, place: PlaceName, at: At): Root | undefined {
  if (!isRecord(value)) {
    reject(at, value);

    return undefined;
  }

  checkFields(value, ROOT_FIELDS, at);

  const id = readName(value.id, child(at, 'id'));
  const segments = readSegments(value.segments, child(at, 'segments'));
  const origin = readOrigin(value, at);

  return id === undefined || segments === undefined || origin === undefined
    ? undefined
    : { id, place, segments, ...origin };
}

function readOrigin(
  value: Readonly<Record<string, unknown>>,
  at: At,
): { readonly base: string } | { readonly parent: string } | undefined {
  if (value.parent === undefined) {
    const base = readChoice(value.base, BASES, child(at, 'base'));

    return base === undefined ? undefined : { base };
  }

  if (value.base !== undefined) {
    reject(child(at, 'parent'), value.parent);

    return undefined;
  }

  const parent = readName(value.parent, child(at, 'parent'));

  return parent === undefined ? undefined : { parent };
}

// The roots with every root left out whose id another root declared before
// it, or whose parent is no root declared before it, so no chain of parents
// loops.
function checkRoots(roots: readonly Located<Root>[]): Root[] {
  return roots.filter(({ value: root, at }, index) => {
    const before = roots.slice(0, index).map(({ value }) => value.id);

    if (before.includes(root.id)) {
      reject(child(at, 'id'), root.id);

      return false;
    }

    if ('parent' in root && !before.includes(root.parent)) {
      reject(child(at, 'parent'), root.parent);

      return false;
    }

    return true;
  }).map(({ value }) => value);
}

function readCollections(
  values: readonly unknown[],
  place: PlaceName,
  at: At,
): Located<Collection>[] {
  return values.flatMap((value, index) => {
    const collectionAt = item(child(at, 'collections'), index);
    const collection = readCollection(value, place, collectionAt);

    return collection === undefined ? [] : [{ value: collection, at: collectionAt }];
  });
}

// A collection; an optional field outside the format is reported and read
// as absent.
function readCollection(value: unknown, place: PlaceName, at: At): Collection | undefined {
  if (!isRecord(value)) {
    reject(at, value);

    return undefined;
  }

  checkFields(value, COLLECTION_FIELDS, at);

  const isTransient = readTransient(value.transient, child(at, 'transient'));
  const id = readName(value.id, child(at, 'id'));
  const root = readName(value.root, child(at, 'root'));
  const keys = readNames(value.keys, child(at, 'keys'));
  const levels = readLevels(value.levels, isTransient, child(at, 'levels'));
  const name = readSegment(value.name, child(at, 'name'));
  const identity = readNames(value.identity, child(at, 'identity'));
  const writer = readChoice(value.writer, WRITERS, child(at, 'writer'));
  const below = readBelow(value.below, child(at, 'below'));
  const exemptUntil = readExemptUntil(value.exemptUntil, child(at, 'exemptUntil'));
  const breaches = readBreaches(value.breaches, child(at, 'breaches'));

  if (
    id === undefined || root === undefined || levels === undefined || name === undefined
    || writer === undefined
  ) {
    return undefined;
  }

  checkKeys({ keys, levels, name }, at);

  return {
    id, place, root, keys, levels, name, identity, writer, below, isTransient, exemptUntil,
    breaches,
  };
}

// A key piece naming a key the collection does not list, and a listed key no
// piece uses.
function checkKeys(collection: Pick<Collection, 'keys' | 'levels' | 'name'>, at: At): void {
  const { keys, levels, name } = collection;
  const pieces = [
    ...(levels === ANY ? [] : levels).flatMap((level, levelIndex) =>
      level.map((piece, index) => ({
        piece, pieceAt: item(item(child(at, 'levels'), levelIndex), index),
      }))),
    ...name.map((piece, index) => ({ piece, pieceAt: item(child(at, 'name'), index) })),
  ];
  const used = pieces.flatMap(({ piece, pieceAt }) =>
    piece.kind === 'key' || piece.kind === 'fixed-key' ? [{ key: piece.key, pieceAt }] : []);

  used
    .filter(({ key }) => !keys.includes(key))
    .forEach(({ key, pieceAt }) => {
      reject(child(pieceAt, 'key'), key);
    });
  keys
    .map((key, index) => ({ key, index }))
    .filter(({ key }) => !used.some((use) => use.key === key))
    .forEach(({ key, index }) => {
      reject(item(child(at, 'keys'), index), key);
    });
}

// The collections with every collection left out whose id another declared
// before it; one whose root is no declared root is reported and kept.
function checkCollections(
  collections: readonly Located<Collection>[],
  rootIds: ReadonlySet<string>,
): Collection[] {
  return collections.filter(({ value: collection, at }, index) => {
    if (!rootIds.has(collection.root)) {
      reject(child(at, 'root'), collection.root);
    }

    if (collections.slice(0, index).some(({ value }) => value.id === collection.id)) {
      reject(child(at, 'id'), collection.id);

      return false;
    }

    return true;
  }).map(({ value }) => value);
}

function readLegacy(value: unknown, rootIds: ReadonlySet<string>, at: At): LegacyShape[] {
  if (!Array.isArray(value)) {
    reject({ field: FILE_FIELD, context: at.context }, value);

    return [];
  }

  return value.flatMap((entry: unknown, index) => {
    const shape = readLegacyShape(entry, rootIds, item(at, index));

    return shape === undefined ? [] : [shape];
  });
}

function readLegacyShape(
  value: unknown,
  rootIds: ReadonlySet<string>,
  at: At,
): LegacyShape | undefined {
  if (!isRecord(value)) {
    reject(at, value);

    return undefined;
  }

  checkFields(value, LEGACY_FIELDS, at);

  const collection = readName(value.collection, child(at, 'collection'));
  const root = readName(value.root, child(at, 'root'));
  const levels = readSegments(value.levels, child(at, 'levels'));
  const name = readSegment(value.name, child(at, 'name'));
  const writers = readTexts(value.writers, child(at, 'writers'));

  if (root !== undefined && !rootIds.has(root)) {
    reject(child(at, 'root'), root);
  }

  return collection === undefined || root === undefined || levels === undefined
    || name === undefined || writers === undefined
    ? undefined
    : { collection, root, levels, name, writers };
}

function readLevels(
  value: unknown,
  isTransient: boolean,
  at: At,
): readonly Segment[] | typeof ANY | undefined {
  if (value === ANY) {
    if (isTransient) {
      return ANY;
    }

    reject(at, value);

    return undefined;
  }

  return readSegments(value, at);
}

function readSegments(value: unknown, at: At): Segment[] | undefined {
  if (!Array.isArray(value)) {
    reject(at, value);

    return undefined;
  }

  const segments = value.map((segment: unknown, index) => readSegment(segment, item(at, index)));

  return segments.every((segment): segment is Segment => segment !== undefined)
    ? segments
    : undefined;
}

function readSegment(value: unknown, at: At): Segment | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    reject(at, value);

    return undefined;
  }

  const pieces = value.map((piece: unknown, index) => readPiece(piece, item(at, index)));

  return pieces.every((piece): piece is Piece => piece !== undefined) ? pieces : undefined;
}

// A piece is told by its fields alone: a literal, a key with a form or with a
// fixed value, an identity with a form, or a name a harness fixes.
function readPiece(value: unknown, at: At): Piece | undefined {
  if (!isRecord(value)) {
    reject(at, value);

    return undefined;
  }

  const { forms } = at.context.vocabulary;

  switch (Object.keys(value).sort().join(' ')) {
    case 'literal': {
      const text = readText(value.literal, child(at, 'literal'));

      return text === undefined ? undefined : { kind: 'literal', text };
    }

    case 'form key': {
      const key = readName(value.key, child(at, 'key'));
      const form = readChoice(value.form, forms, child(at, 'form'));

      return key === undefined || form === undefined ? undefined : { kind: 'key', key, form };
    }

    case 'key value': {
      const key = readName(value.key, child(at, 'key'));
      const fixed = readText(value.value, child(at, 'value'));

      return key === undefined || fixed === undefined
        ? undefined
        : { kind: 'fixed-key', key, value: fixed };
    }

    case 'form identity': {
      const identity = readName(value.identity, child(at, 'identity'));
      const form = readChoice(value.form, forms, child(at, 'form'));

      return identity === undefined || form === undefined
        ? undefined
        : { kind: 'identity', identity, form };
    }

    case 'harness': {
      const form = readChoice(value.harness, forms, child(at, 'harness'));

      return form === undefined ? undefined : { kind: 'harness', form };
    }

    default:
      reject(at, value);

      return undefined;
  }
}

// The breaches; one outside the format is reported and left out, and a list
// outside the format reads as none.
function readBreaches(value: unknown, at: At): Breach[] {
  if (value === undefined) {
    return [];
  }

  if (!Array.isArray(value) || value.length === 0) {
    reject(at, value);

    return [];
  }

  return value.flatMap((entry: unknown, index) => {
    const breach = readBreach(entry, item(at, index));

    return breach === undefined ? [] : [breach];
  });
}

function readBreach(value: unknown, at: At): Breach | undefined {
  if (!isRecord(value)) {
    reject(at, value);

    return undefined;
  }

  checkFields(value, BREACH_FIELDS, at);

  const kind = readChoice(value.kind, at.context.vocabulary.breaches, child(at, 'kind'));
  const judge = BREACH_JUDGES.get(kind ?? '');

  if (kind === undefined || judge === undefined) {
    return undefined;
  }

  if (!judge.hasKey) {
    if (value.key === undefined) {
      return { kind, key: undefined };
    }

    reject(child(at, 'key'), value.key);

    return undefined;
  }

  const key = readName(value.key, child(at, 'key'));

  return key === undefined ? undefined : { kind, key };
}

function readBelow(value: unknown, at: At): typeof ANY | undefined {
  if (value === undefined || value === ANY) {
    return value;
  }

  reject(at, value);

  return undefined;
}

function readExemptUntil(value: unknown, at: At): string | undefined {
  return value === undefined ? undefined : readChoice(value, at.context.vocabulary.parts, at);
}

function readTransient(value: unknown, at: At): boolean {
  if (value !== undefined && value !== true) {
    reject(at, value);
  }

  return value === true;
}

function readArray(value: unknown, at: At): readonly unknown[] {
  if (Array.isArray(value)) {
    return value;
  }

  reject(at, value);

  return [];
}

// Distinct names; an element outside the form or named twice is reported and
// left out.
function readNames(value: unknown, at: At): string[] {
  if (!Array.isArray(value)) {
    reject(at, value);

    return [];
  }

  return value.flatMap((name: unknown, index) => {
    const nameAt = item(at, index);
    const checked = readName(name, nameAt);

    if (checked === undefined) {
      return [];
    }

    if (value.indexOf(checked) !== index) {
      reject(nameAt, checked);

      return [];
    }

    return [checked];
  });
}

// Distinct texts that are not empty, or undefined when one is not.
function readTexts(value: unknown, at: At): string[] | undefined {
  if (!Array.isArray(value)) {
    reject(at, value);

    return undefined;
  }

  const texts = value.filter((text: unknown): text is string => typeof text === 'string');
  const isDistinct = texts.every((text, index) => text !== '' && texts.indexOf(text) === index);

  if (isDistinct && texts.length === value.length) {
    return texts;
  }

  reject(at, value);

  return undefined;
}

function readName(value: unknown, at: At): string | undefined {
  if (typeof value === 'string' && NAME_FORM.test(value)) {
    return value;
  }

  reject(at, value);

  return undefined;
}

// A text of one path segment: not empty and holding no separator.
function readText(value: unknown, at: At): string | undefined {
  if (typeof value === 'string' && value !== '' && !value.includes('/')) {
    return value;
  }

  reject(at, value);

  return undefined;
}

function readChoice(value: unknown, choices: readonly string[], at: At): string | undefined {
  if (typeof value === 'string' && choices.includes(value)) {
    return value;
  }

  reject(at, value);

  return undefined;
}

function checkFields(
  value: Readonly<Record<string, unknown>>,
  allowed: readonly string[],
  at: At,
): void {
  Object.keys(value)
    .filter((name) => !allowed.includes(name))
    .forEach((name) => {
      reject(child(at, name), value[name]);
    });
}

function child(at: At, name: string): At {
  return { field: at.field === '' ? name : `${ at.field }.${ name }`, context: at.context };
}

function item(at: At, index: number): At {
  return { field: `${ at.field }[${ String(index) }]`, context: at.context };
}

// Reports the value at its field.
function reject(at: At, value: unknown): void {
  const field = at.field === '' ? FILE_FIELD : at.field;
  const shown = value === undefined ? 'nothing' : JSON.stringify(value);

  at.context.violations.push(`${ PREFIX }: ${ at.context.file }: ${ field }: ${ shown } is not `
    + "allowed here; write the form of the plan's D2");
}

// Judgments a2 to a7 over declarations of the right format.
function judgeLayout(layout: Layout): string[] {
  const projectTopNames = new Set(layout.collections.flatMap((collection) => {
    const below = getStoreSegments(collection, layout);

    return below?.isProject === true ? getTopName(below.segments) : [];
  }));
  const collectionIds = new Set(layout.collections.map(({ id }) => id));

  return [
    ...layout.collections.flatMap((collection) =>
      judgeCollection(collection, layout, projectTopNames)),
    ...layout.legacy.flatMap((shape, index) => collectionIds.has(shape.collection)
      ? []
      : [
        `${ PREFIX }: ${ LEGACY_FILE }: entry ${ String(index + 1) } names `
        + `${ shape.collection }, which no place file declares`,
      ]),
  ];
}

function judgeCollection(
  collection: Collection,
  layout: Layout,
  projectTopNames: ReadonlySet<string>,
): string[] {
  const { id, breaches, exemptUntil } = collection;
  const listed = (kind: string, key?: string): boolean =>
    breaches.some((breach) => breach.kind === kind && breach.key === key);
  const sharedTopName = getSharedTopName(collection, layout, projectTopNames);
  const facts: Facts = {
    keysInName: getKeysInName(collection),
    levelKeys: getLevelKeys(collection, layout),
    sharesTopName: sharedTopName !== undefined,
  };
  const isExemptionWhole = (breaches.length > 0) === (exemptUntil !== undefined);

  return [
    ...[...facts.keysInName]
      .filter((key) => !listed(KEY_IN_NAME, key))
      .map((key) => `${ PREFIX }: ${ id }: the key ${ key } sits in a name and no `
        + `${ KEY_IN_NAME } breach lists it; make it a level, or list the breach with `
        + 'exemptUntil'),
    ...breaches
      .filter(({ kind, key }) => BREACH_JUDGES.get(kind)?.holds(facts, key) === false)
      .map(({ kind, key }) => `${ PREFIX }: ${ id }: the breach `
        + `${ key === undefined ? kind : `${ kind } ${ key }` } no longer holds; remove it`),
    ...judgeIdentity(collection),
    ...(sharedTopName === undefined || listed(TOP_NAME_SHARED)
      ? []
      : [
        `${ PREFIX }: the machine store top name ${ sharedTopName } is also a project store top `
        + `name; rename one, or list ${ TOP_NAME_SHARED } on ${ id }`,
      ]),
    ...(isExemptionWhole
      ? []
      : [`${ PREFIX }: ${ id }: breaches and exemptUntil come together; set both or neither`]),
  ];
}

function judgeIdentity(collection: Collection): string[] {
  const { id, identity, levels, name } = collection;
  const inName = getIdentities(name);
  const anywhere = [...(levels === ANY ? [] : levels).flatMap(getIdentities), ...inName];

  return [
    ...[...new Set(anywhere)]
      .filter((found) => !identity.includes(found))
      .map((found) =>
        `${ PREFIX }: ${ id }: the identity ${ found } is not declared in its identity list`),
    ...identity
      .filter((declared) => !inName.includes(declared))
      .map((declared) =>
        `${ PREFIX }: ${ id }: the identity ${ declared } is declared but absent from the name`),
  ];
}

function getIdentities(segment: Segment): string[] {
  return segment.flatMap((piece) => piece.kind === 'identity' ? [piece.identity] : []);
}

// The keys in the name, and in a level that holds other pieces beside them.
function getKeysInName(collection: Collection): Set<string> {
  const { levels, name } = collection;
  const compound = (levels === ANY ? [] : levels).filter((level) => level.length > 1);

  return new Set([...compound, name].flatMap((segment) => segment.flatMap((piece) =>
    piece.kind === 'key' || piece.kind === 'fixed-key' ? [piece.key] : [])));
}

// The keys that are a level of their own, in the collection's levels or in
// the segments of its roots.
function getLevelKeys(collection: Collection, layout: Layout): Set<string> {
  const { levels } = collection;
  const segments = [
    ...getRootChain(collection.root, layout).flatMap((root) => root.segments),
    ...(levels === ANY ? [] : levels),
  ];

  return new Set(segments.flatMap(([piece, ...rest]) =>
    rest.length === 0 && (piece?.kind === 'key' || piece?.kind === 'fixed-key')
      ? [piece.key]
      : []));
}

// The top name a machine store collection shares with the project store.
function getSharedTopName(
  collection: Collection,
  layout: Layout,
  projectTopNames: ReadonlySet<string>,
): string | undefined {
  const below = getStoreSegments(collection, layout);

  if (collection.place !== 'machine' || below === undefined || below.isProject) {
    return undefined;
  }

  return getTopName(below.segments).find((name) => projectTopNames.has(name));
}

// The segments of a collection below the store root its roots lead to: the
// project store, or a machine root of the same segments. A collection of
// levels "any" has only its roots' segments.
function getStoreSegments(
  collection: Collection,
  layout: Layout,
): { readonly isProject: boolean; readonly segments: readonly Segment[] } | undefined {
  const chain = getRootChain(collection.root, layout);
  const projectStore = layout.roots.find(({ id }) => id === PROJECT_STORE);
  const storeText = projectStore === undefined ? undefined : getText(projectStore.segments);
  const storeIndex = chain.findIndex((root) => root.id === PROJECT_STORE
    || (root.place === 'machine' && storeText !== undefined
      && getText(root.segments) === storeText));
  const store = chain[storeIndex];

  if (store === undefined) {
    return undefined;
  }

  const { levels, name } = collection;

  return {
    isProject: store.id === PROJECT_STORE,
    segments: [
      ...chain.slice(0, storeIndex).reverse().flatMap((root) => root.segments),
      ...(levels === ANY ? [] : [...levels, name]),
    ],
  };
}

// The first segment as a name, when it holds literals alone.
function getTopName(segments: readonly Segment[]): string[] {
  const [first] = segments;
  const text = first === undefined ? undefined : getText([first]);

  return text === undefined ? [] : [text];
}

// The segments as one path text, when they hold literals alone.
function getText(segments: readonly Segment[]): string | undefined {
  const texts = segments.map((segment) =>
    segment.map((piece) => piece.kind === 'literal' ? piece.text : undefined));

  return texts.every((pieces) => pieces.every((piece) => piece !== undefined))
    ? texts.map((pieces) => pieces.join('')).join('/')
    : undefined;
}

// The root and its parents, nearest first; each parent is declared before
// its child, so the chain ends.
function getRootChain(rootId: string, layout: Layout): Root[] {
  const root = layout.roots.find(({ id }) => id === rootId);

  if (root === undefined) {
    return [];
  }

  return [root, ...('parent' in root ? getRootChain(root.parent, layout) : [])];
}
