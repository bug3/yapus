import { existsSync } from 'node:fs';
import { type Fields, readRecord } from '../../../shared/files/read-record.ts';
import { writeRecord } from '../../../shared/files/write-record.ts';
import { isRecord } from '../../../shared/is-record.ts';
import { getSettingPath, type Leaf } from '../../../shared/settings/resolve-setting.ts';
import { type CountStart, getCountStart, type KnownFiles } from './count-session-lines.ts';
import { getSessionTree, type SessionTree } from './get-session-tree.ts';

const BASELINE: Leaf = { plugin: 'orchestra', name: 'reread.json' };
const MS_PER_SECOND = 1000;

// The session a hook speaks for and the directory it works in.
export interface Place {
  readonly sessionId: string;
  readonly directory: string;
  readonly dataDirectory: string;
  readonly env: NodeJS.ProcessEnv;
}

// What the session's change is counted from, and in which work tree.
export interface Baseline extends CountStart {
  readonly root: string;
  // The lines the session was sent back for, once it was.
  readonly askedLines?: number | undefined;
  // The background commands a stop has waited for already.
  readonly awaited: readonly string[];
}

export function hasBaseline(place: Place): boolean {
  return existsSync(getPath(place));
}

// Whether counting failed in this session before, so that no later stop waits
// for the same failure.
export function isGivenUp(place: Place): boolean {
  return readFile(place)?.isGivenUp === true;
}

// Writes down that counting failed.
export function giveUp(place: Place): void {
  writeRecord(getPath(place), { isGivenUp: true });
}

// The session's baseline, or undefined when none stands or the file holds
// none; the next stop then sets it anew.
export function readBaseline(place: Place): Baseline | undefined {
  const { root, seconds, revision, files, unread, awaited, askedLines } = readFile(place) ?? {};

  return typeof root === 'string' && typeof seconds === 'number'
    && typeof revision === 'string' && isKnownFiles(files)
    && isTextList(unread) && isTextList(awaited)
    ? {
      root,
      seconds,
      revision,
      files,
      unread,
      awaited,
      askedLines: typeof askedLines === 'number' ? askedLines : undefined,
    }
    : undefined;
}

export function writeBaseline(place: Place, baseline: Baseline): void {
  writeRecord(getPath(place), baseline);
}

// Sets the baseline to the tree as it stands. Outside git, and before the
// first commit, there is nothing to count from, and nothing is written.
export function setBaseline(place: Place): void {
  const tree = getSessionTree(place.directory, place.env);

  if (tree !== undefined) {
    writeBaseline(place, makeBaseline(tree, []));
  }
}

// The baseline of the tree as it stands.
export function makeBaseline(tree: SessionTree, awaited: readonly string[]): Baseline {
  const seconds = Math.floor(Date.now() / MS_PER_SECOND);

  return { ...getCountStart(tree, seconds), root: tree.root, awaited };
}

// The record as the file holds it, or undefined for one that is missing or
// damaged.
function readFile(place: Place): Fields | undefined {
  try {
    return readRecord(getPath(place));
  } catch {
    return undefined;
  }
}

function getPath({ dataDirectory, sessionId }: Place): string {
  return getSettingPath(dataDirectory, BASELINE, sessionId);
}

function isKnownFiles(value: unknown): value is KnownFiles {
  return isRecord(value) && Object.values(value).every(isTextList);
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((text) => typeof text === 'string');
}
