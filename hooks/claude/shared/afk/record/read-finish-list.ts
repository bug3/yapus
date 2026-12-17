import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../../../../shared/is-record.ts';
import { RUN_FILES } from '../../../../shared/afk/get-run-directory.ts';
import {
  type CommandCheck,
  type Fence,
  finishLimits,
  type FinishItem,
  type FinishList,
  type ReviewCheck,
} from '../../../../shared/afk/finish-limits.ts';

export type ReadFinishList =
  | { readonly kind: 'list'; readonly list: FinishList; readonly text: string }
  | { readonly kind: 'failure'; readonly reason: string };

const MISSING = 'ENOENT';
// What follows the path in the reason a list cannot be used for.
const NOT_FORM = 'is not {"items":[{"id","text","check"}],"fences":[{"text","paths"}]}';
const BAD_BRANCH = 'holds a "branch" that is not a non-empty string; write there the short name'
  + ' of the branch the run\'s commits land on, or leave it out';

// The run's finish.json with its text, or why it cannot be used: it does
// not exist, it is not of the form of FinishList, or, of that form, it holds
// a branch that is not a non-empty string. A command check without a limit
// gets the default; the limits' range and sum are the finish check's to
// judge.
export function readFinishList(runDirectory: string): ReadFinishList {
  const path = join(runDirectory, RUN_FILES.finish);
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return { kind: 'failure', reason: `${ path } does not exist; write the finish list first` };
    }

    throw error;
  }

  const list = parseFinishList(text);

  return typeof list === 'string'
    ? { kind: 'failure', reason: `${ path } ${ list }` }
    : { kind: 'list', list, text };
}

// The list, or what follows the path in the reason it cannot be used for.
function parseFinishList(text: string): FinishList | string {
  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    return NOT_FORM;
  }

  if (!isRecord(value) || !Array.isArray(value.items) || !Array.isArray(value.fences)) {
    return NOT_FORM;
  }

  const { branch } = value;
  const items = value.items.map(parseItem);
  const fences = value.fences.map(parseFence);

  if (!items.every(isDefined) || !fences.every(isDefined)) {
    return NOT_FORM;
  }

  if (branch === undefined) {
    return { items, fences };
  }

  return typeof branch === 'string' && branch !== '' ? { branch, items, fences } : BAD_BRANCH;
}

function parseItem(value: unknown): FinishItem | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const { id, text, criterion } = value;
  const check = parseCheck(value.check);

  if (typeof id !== 'string' || typeof text !== 'string' || check === undefined) {
    return undefined;
  }

  if (criterion === undefined) {
    return { id, text, check };
  }

  return typeof criterion === 'string' ? { id, text, criterion, check } : undefined;
}

function parseCheck(value: unknown): CommandCheck | ReviewCheck | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const { kind, command, limitSeconds = finishLimits.defaultSeconds, paths } = value;

  if (kind === 'command') {
    return typeof command === 'string' && typeof limitSeconds === 'number'
      ? { kind, command, limitSeconds }
      : undefined;
  }

  return kind === 'review' && isStrings(paths) ? { kind, paths } : undefined;
}

function parseFence(value: unknown): Fence | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const { text, paths } = value;

  return typeof text === 'string' && isStrings(paths) ? { text, paths } : undefined;
}

function isStrings(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((element) => typeof element === 'string');
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}
