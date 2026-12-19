import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isRecord } from '../../../../../shared/is-record.ts';
import type { Target } from '../../../../../shared/settings/get-target.ts';
import { getSettingPath, type Leaf } from '../../../../../shared/settings/resolve-setting.ts';

// The report heads the stops past the run's deadline were blocked with,
// beside the run state: the session's afk-stop-heads.json, at the path
// getSettingPath gives.
export const HEADS: Leaf = { plugin: 'autonomia', name: 'afk-stop-heads.json' };

interface HeadsGiven {
  readonly runId: string;
  readonly heads: readonly string[];
}

// Whether the run's stops past the deadline have not yet been blocked with
// this head, recording it when they have not, so each head blocks one stop
// at most and the stop after it passes.
export function markHeadGiven(target: Target, runId: string, head: string): boolean {
  const path = getSettingPath(target.dataDir, HEADS, target.sessionId);
  const given = readHeadsGiven(path);
  const heads = given?.runId === runId ? given.heads : [];

  if (heads.includes(head)) {
    return false;
  }

  const next: HeadsGiven = { runId, heads: [...heads, head] };

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ JSON.stringify(next) }\n`);

  return true;
}

// The heads the file holds, or undefined when there is none or it is not of
// its form; a file that exists but cannot be read throws.
function readHeadsGiven(path: string): HeadsGiven | undefined {
  let text: string;

  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }

    throw error;
  }

  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }

  if (!isRecord(value) || typeof value.runId !== 'string') {
    return undefined;
  }

  const { heads } = value;

  return Array.isArray(heads) && heads.every((head): head is string => typeof head === 'string')
    ? { runId: value.runId, heads }
    : undefined;
}
