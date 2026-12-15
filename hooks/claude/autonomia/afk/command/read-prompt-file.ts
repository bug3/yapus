import { readFileSync, rmSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import type { PromptFile } from '../prompt/write-prompt-file.ts';
import { getPromptPath } from '../../../shared/afk/state/get-run-state-path.ts';

export type ReadPrompt =
  | { readonly kind: 'prompt'; readonly file: PromptFile }
  | { readonly kind: 'failure'; readonly detail: string };

const MISSING = 'ENOENT';
const POLL_MS = 50;
// Room for slow prompt hooks of other plugins on the same prompt.
const FRESH_MS = 60 * 1000;

// The session's prompt file in the plugin's data directory, waiting up to
// limitMs for the prompt hook to write it, which it does about 0.1 s before
// the skill's shell line runs. The file is removed once read, so a later /afk
// never reads this prompt again, and a file older than FRESH_MS is removed
// unread and waited past as none.
export async function readPromptFile(
  pluginDataDir: string,
  sessionId: string,
  limitMs: number,
): Promise<ReadPrompt> {
  const path = getPromptPath(pluginDataDir, sessionId);
  const now = Date.now();
  const deadline = now + limitMs;
  let text = readFreshText(path, now);

  while (text === undefined && Date.now() < deadline) {
    await sleep(POLL_MS);
    text = readFreshText(path, now);
  }

  if (text === undefined) {
    return {
      kind: 'failure',
      detail: `the prompt hook wrote no ${ path } within ${ String(limitMs / 1000) } seconds; `
        + 'check that the autonomia plugin is enabled, then type /afk again',
    };
  }

  rmSync(path, { force: true });

  const file = parsePromptFile(text);

  return file === undefined
    ? { kind: 'failure', detail: `${ path } is not a prompt file; type /afk again` }
    : { kind: 'prompt', file };
}

// The file's text, or undefined while it does not exist or holds a prompt
// written more than FRESH_MS before now, which it removes: the file of an
// earlier prompt whose skill line never ran, not of the prompt /afk runs for.
function readFreshText(path: string, now: number): string | undefined {
  const text = readText(path);
  const file = text === undefined ? undefined : parsePromptFile(text);

  if (file !== undefined && Date.parse(file.time) < now - FRESH_MS) {
    rmSync(path, { force: true });

    return undefined;
  }

  return text;
}

// The file's text, or undefined while it does not exist.
function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === MISSING) {
      return undefined;
    }

    throw new Error(`cannot read ${ path }: ${ getFirstLine(error) }`, { cause: error });
  }
}

function parsePromptFile(text: string): PromptFile | undefined {
  let fields: unknown;

  try {
    fields = JSON.parse(text);
  } catch {
    return undefined;
  }

  if (!isRecord(fields)) {
    return undefined;
  }

  const { time, prompt, projectRoot, workRoot, recordDirectory } = fields;

  // A time Date.parse cannot read gives no age, so the file counts as none. A
  // file with no work root is one whose work root is the project root. A file
  // with no record directory is one whose hook resolved none; the directory
  // is kept as the hook resolved it, so the run names the one the decisions
  // start text names.
  return typeof time === 'string' && !Number.isNaN(Date.parse(time))
    && typeof prompt === 'string' && typeof projectRoot === 'string' && isAbsolute(projectRoot)
    && (workRoot === undefined || (typeof workRoot === 'string' && isAbsolute(workRoot)))
    && (recordDirectory === undefined || typeof recordDirectory === 'string')
    ? { time, prompt, projectRoot, ...workRoot === undefined ? {} : { workRoot }, recordDirectory }
    : undefined;
}
