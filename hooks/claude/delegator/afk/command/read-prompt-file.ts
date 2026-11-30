import { readFileSync, rmSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import type { PromptFile } from '../prompt/write-prompt-file.ts';
import { getPromptPath } from '../state/get-run-state-path.ts';

export type ReadPrompt =
  | { readonly kind: 'prompt'; readonly file: PromptFile }
  | { readonly kind: 'failure'; readonly detail: string };

const MISSING = 'ENOENT';
const POLL_MS = 50;

// The session's prompt file, waiting up to limitMs for the prompt hook to
// write it, which it does about 0.1 s before the skill's shell line runs. The
// file is removed once read, so a later /afk never reads this prompt again.
export async function readPromptFile(
  dataDir: string,
  sessionId: string,
  limitMs: number,
): Promise<ReadPrompt> {
  const path = getPromptPath(dataDir, sessionId);
  const deadline = Date.now() + limitMs;
  let text = readText(path);

  while (text === undefined && Date.now() < deadline) {
    await sleep(POLL_MS);
    text = readText(path);
  }

  if (text === undefined) {
    return {
      kind: 'failure',
      detail: `the prompt hook wrote no ${ path } within ${ String(limitMs / 1000) } seconds; `
        + 'check that the delegator plugin is enabled, then type /afk again',
    };
  }

  rmSync(path, { force: true });

  const file = parsePromptFile(text);

  return file === undefined
    ? { kind: 'failure', detail: `${ path } is not a prompt file; type /afk again` }
    : { kind: 'prompt', file };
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

  const { time, prompt, projectRoot } = fields;

  return typeof time === 'string' && typeof prompt === 'string'
    && typeof projectRoot === 'string' && isAbsolute(projectRoot)
    ? { time, prompt, projectRoot }
    : undefined;
}
